import type { IBinaryData, IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { transportFailure, zandoviError } from '../../transport/errors';
import { cancellableSleep, zandoviRequest } from '../../transport/request';

export type MediaKind = 'video' | 'audio';

export const MEDIA_POLL_INTERVAL_MS = 2_000;
/** 10 minutes of polling every 2 s. */
export const MEDIA_MAX_POLLS = 300;
const UPLOAD_TIMEOUT_MS = 10 * 60_000;
export const MAX_BYTES: Record<MediaKind, number> = {
	video: 500 * 1024 * 1024,
	audio: 20 * 1024 * 1024,
};
const TYPE_BY_EXTENSION: Record<string, string> = {
	mp4: 'video/mp4',
	mov: 'video/quicktime',
	webm: 'video/webm',
	mp3: 'audio/mpeg',
	m4a: 'audio/mp4',
	wav: 'audio/wav',
};

export function mediaReference(id: unknown): string {
	return `zandovi://media/${String(id)}`;
}

/** The binary's own type, else the one its file extension implies; generic types count as none. */
function contentTypeOf(binary: IBinaryData): string {
	const declared = binary.mimeType?.split(';')[0].trim().toLowerCase() ?? '';
	if (declared && declared !== 'application/octet-stream') return declared;
	const extension = (binary.fileExtension ?? binary.fileName?.split('.').pop() ?? '')
		.replace(/^\./, '')
		.toLowerCase();
	return TYPE_BY_EXTENSION[extension] ?? (declared || 'application/octet-stream');
}

function tooLarge(this: IExecuteFunctions, kind: MediaKind, bytes: number, itemIndex: number) {
	const limit = MAX_BYTES[kind] / (1024 * 1024);
	return new NodeOperationError(
		this.getNode(),
		`File is ${(bytes / (1024 * 1024)).toFixed(1)} MB; the limit is ${limit} MB for ${kind}`,
		{ itemIndex },
	);
}

/** `GET /media/{id}`. */
export async function getMediaAsset(
	this: IExecuteFunctions,
	id: string,
	operation: string,
): Promise<IDataObject> {
	const response = await zandoviRequest.call(this, {
		method: 'GET',
		path: `/media/${encodeURIComponent(id)}`,
		resource: 'Media',
		operation,
	});
	return response.body as IDataObject;
}

/** Polls the asset until it is READY; a FAILED asset or a wait past 10 minutes throws. */
export async function waitForReady(
	this: IExecuteFunctions,
	id: string,
	operation: string,
): Promise<IDataObject> {
	for (let poll = 0; ; poll++) {
		const asset = await getMediaAsset.call(this, id, operation);
		if (asset.status === 'READY') return asset;
		if (asset.status === 'FAILED') {
			throw new NodeOperationError(
				this.getNode(),
				`Media ${id} failed processing: ${String(asset.errorCode ?? 'unknown error')}`,
			);
		}
		if (poll >= MEDIA_MAX_POLLS) {
			throw new NodeOperationError(
				this.getNode(),
				`Media ${id} is still ${String(asset.status)} after ${(MEDIA_MAX_POLLS * MEDIA_POLL_INTERVAL_MS) / 60_000} min; check it later with its ID`,
			);
		}
		await cancellableSleep(this, MEDIA_POLL_INTERVAL_MS);
	}
}

/**
 * Uploads a binary field of the input item through the three-step flow (create, PUT to storage,
 * complete) and returns the asset ID; the asset is then PROCESSING (AC12.2).
 */
export async function uploadBinary(
	this: IExecuteFunctions,
	itemIndex: number,
	field: string,
	kind: MediaKind,
	operation: string,
): Promise<{ id: string; status: string }> {
	const binary = this.getInputData()[itemIndex]?.binary?.[field];
	if (!binary) {
		throw new NodeOperationError(
			this.getNode(),
			`Input item ${itemIndex} has no binary field '${field}'`,
			{ itemIndex },
		);
	}
	// Refuse an oversized file before loading it into memory, then check the bytes read.
	if (typeof binary.bytes === 'number' && binary.bytes > MAX_BYTES[kind])
		throw tooLarge.call(this, kind, binary.bytes, itemIndex);
	const buffer = await this.helpers.getBinaryDataBuffer(itemIndex, field);
	if (buffer.length > MAX_BYTES[kind]) throw tooLarge.call(this, kind, buffer.length, itemIndex);
	const contentType = contentTypeOf(binary);

	const reserved = (
		await zandoviRequest.call(this, {
			method: 'POST',
			path: '/media/uploads',
			body: {
				kind,
				filename: binary.fileName ?? (kind === 'video' ? 'video.mp4' : 'audio.mp3'),
				contentType,
				sizeBytes: buffer.length,
			},
			resource: 'Media',
			operation,
		})
	).body as { assetId: string; uploadUrl: string; uploadHeaders?: Record<string, string> };

	// The bytes go straight to storage with the headers the API signed; no Zandovi credential.
	let put: { statusCode: number };
	try {
		put = (await this.helpers.httpRequest({
			method: 'PUT',
			url: reserved.uploadUrl,
			headers: reserved.uploadHeaders ?? {},
			body: buffer,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
			timeout: UPLOAD_TIMEOUT_MS,
		})) as { statusCode: number };
	} catch (error) {
		throw zandoviError(this.getNode(), transportFailure(error));
	}
	if (put.statusCode < 200 || put.statusCode >= 300) {
		throw zandoviError(this.getNode(), {
			message: `Uploading the file to storage failed (status ${put.statusCode})`,
			status: put.statusCode,
			code: 'UPLOAD_FAILED',
		});
	}

	const completed = (
		await zandoviRequest.call(this, {
			method: 'POST',
			path: `/media/${encodeURIComponent(reserved.assetId)}/complete`,
			resource: 'Media',
			operation,
		})
	).body as { assetId?: string; status?: string };
	return { id: reserved.assetId, status: String(completed.status ?? 'PROCESSING') };
}
