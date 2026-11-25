import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { transportFailure, zandoviError } from '../../transport/errors';
import { cancellableSleep, REQUEST_TIMEOUT_MS, zandoviRequest } from '../../transport/request';

export const POLL_INTERVAL_MS = 5_000;
/** 10 minutes of polling every 5 s (AC12.1). */
export const MAX_POLLS = 120;
export const MP4_TYPE = 'video/mp4';
const RESOURCE = 'Video job';

/** The Job ID field of Get Job, Get Result and Cancel. */
export const jobIdProperty: INodeProperties = {
	displayName: 'Job ID',
	name: 'jobId',
	type: 'string',
	default: '',
	required: true,
	placeholder: 'e.g. 019a6b71-2f4c-7e08-9d31-5b7c2e40f118',
	description: 'The ID of the video render job, as Video → Render returns it in jobId',
};

/** The Put Output File in Field field of the operations that return the MP4. */
export const binaryPropertyNameProperty: INodeProperties = {
	displayName: 'Put Output File in Field',
	name: 'binaryPropertyName',
	type: 'string',
	default: 'data',
	required: true,
	hint: 'The name of the output binary field to put the file in',
	description: 'The binary field of the output item that receives the MP4 file',
};

export function jobIdOf(this: IExecuteFunctions, itemIndex: number): string {
	return String(this.getNodeParameter('jobId', itemIndex)).trim();
}

export function jobPath(jobId: string, suffix = ''): string {
	return `/video-jobs/${encodeURIComponent(jobId)}${suffix}`;
}

export function isTerminal(job: IDataObject): boolean {
	return job.status === 'COMPLETED' || job.status === 'FAILED';
}

/** `GET /video-jobs/{id}`: the job's status, progress and, once completed, its download link. */
export async function getJob(
	this: IExecuteFunctions,
	jobId: string,
	operation: string,
): Promise<IDataObject> {
	const response = await zandoviRequest.call(this, {
		method: 'GET',
		path: jobPath(jobId),
		resource: RESOURCE,
		operation,
	});
	return response.body as IDataObject;
}

/**
 * Polls the job every 5 s until it is COMPLETED or FAILED, at most MAX_POLLS times (AC12.1). A job
 * still running after that is returned as it stands; the caller decides what that means (E48).
 */
export async function pollJob(
	this: IExecuteFunctions,
	jobId: string,
	operation: string,
): Promise<IDataObject> {
	let job: IDataObject = { jobId };
	for (let poll = 0; poll < MAX_POLLS; poll++) {
		await cancellableSleep(this, POLL_INTERVAL_MS);
		job = await getJob.call(this, jobId, operation);
		if (isTerminal(job)) return job;
	}
	return job;
}

/**
 * Downloads a presigned storage link with n8n's plain HTTP helper: the link is already signed, so
 * the Zandovi credential (and its API key) is never sent to the storage host.
 */
export async function downloadFile(this: IExecuteFunctions, url: string): Promise<Buffer> {
	let response: { statusCode: number; body: unknown };
	try {
		response = (await this.helpers.httpRequest({
			method: 'GET',
			url,
			encoding: 'arraybuffer',
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
			timeout: REQUEST_TIMEOUT_MS * 5,
		})) as { statusCode: number; body: unknown };
	} catch (error) {
		throw zandoviError(this.getNode(), transportFailure(error));
	}
	if (response.statusCode < 200 || response.statusCode >= 300) {
		throw zandoviError(this.getNode(), {
			message: `Downloading the video from storage failed (status ${response.statusCode}); the link may have expired, run Get Result again`,
			status: response.statusCode,
			code: 'DOWNLOAD_FAILED',
		});
	}
	const body = response.body;
	return Buffer.isBuffer(body) ? body : Buffer.from(body as ArrayBuffer);
}

/** The MP4's bytes as the binary field the item asked for, and the facts about the file. */
export async function mp4Binary(
	this: IExecuteFunctions,
	itemIndex: number,
	jobId: string,
	bytes: Buffer,
) {
	const fileName = `video-${jobId}.mp4`;
	const binaryPropertyName = this.getNodeParameter('binaryPropertyName', itemIndex) as string;
	const binary = await this.helpers.prepareBinaryData(bytes, fileName, MP4_TYPE);
	return {
		facts: { fileName, mimeType: MP4_TYPE, fileSize: bytes.length },
		binary: { [binaryPropertyName]: binary },
	};
}
