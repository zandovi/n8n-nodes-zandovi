import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	ResourceMapperValue,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { idempotencyKey } from '../../shared/idempotency';
import type { ZandoviOperation } from '../../shared/operations';
import { isUuid, TEMPLATE_ID_MESSAGE } from '../../shared/templateLocator';
import { NO_VARIABLES_MESSAGE, toVariables } from '../../shared/variablesMapper';
import { zandoviRequest } from '../../transport/request';
import { binaryPropertyNameProperty, downloadFile, mp4Binary, pollJob } from './job';
import { mediaReference, uploadBinary, waitForReady } from './media';

const OPERATION = 'Video → Render';

interface RenderOptions {
	trimStart?: number;
	trimEnd?: number;
	idempotencyKey?: string;
}

function videoTemplateIdOf(this: IExecuteFunctions, itemIndex: number): string {
	const value = String(this.getNodeParameter('videoTemplateId', itemIndex, '')).trim();
	if (!isUuid(value))
		throw new NodeOperationError(this.getNode(), TEMPLATE_ID_MESSAGE, { itemIndex });
	return value;
}

/** The clip variable's value for the chosen Clip source; undefined keeps the template's default clip. */
async function clipValue(this: IExecuteFunctions, itemIndex: number): Promise<string | undefined> {
	const source = this.getNodeParameter('clipSource', itemIndex, 'default') as string;
	if (source === 'library') {
		const id = String(this.getNodeParameter('clipMediaId', itemIndex, '')).trim();
		if (!id)
			throw new NodeOperationError(this.getNode(), 'Choose a clip from the media library', {
				itemIndex,
			});
		return mediaReference(id);
	}
	if (source === 'url') {
		const url = String(this.getNodeParameter('clipUrl', itemIndex, '')).trim();
		if (!url) throw new NodeOperationError(this.getNode(), 'Enter the clip URL', { itemIndex });
		return url;
	}
	if (source === 'binary') {
		const field = this.getNodeParameter('clipBinaryProperty', itemIndex, 'data') as string;
		const { id } = await uploadBinary.call(this, itemIndex, field, 'video', OPERATION);
		await waitForReady.call(this, id, OPERATION);
		return mediaReference(id);
	}
	return undefined;
}

async function execute(this: IExecuteFunctions, itemIndex: number): Promise<INodeExecutionData[]> {
	const templateId = videoTemplateIdOf.call(this, itemIndex);
	const options = this.getNodeParameter('options', itemIndex, {}) as RenderOptions;
	const mapper = this.getNodeParameter('variables', itemIndex, null) as ResourceMapperValue | null;
	const variables: Record<string, string> = toVariables(mapper?.value);
	const clipSource = this.getNodeParameter('clipSource', itemIndex, 'default') as string;
	const clip = await clipValue.call(this, itemIndex);
	if (clip !== undefined) variables.clip = clip;

	const body: IDataObject = { variables };
	if (options.trimStart !== undefined || options.trimEnd !== undefined) {
		const trim: IDataObject = { start: options.trimStart ?? 0 };
		if (options.trimEnd !== undefined) trim.end = options.trimEnd;
		body.trim = trim;
	}
	// A binary clip is uploaded again on a retry and gets a new asset ID, so a derived key would
	// meet a different body (IDEMPOTENCY_KEY_REUSED); only an explicit key is sent for it.
	const key =
		options.idempotencyKey ||
		(clipSource === 'binary' ? undefined : idempotencyKey.call(this, itemIndex));

	const submitted = (
		await zandoviRequest.call(this, {
			method: 'POST',
			path: `/video-templates/${templateId}/renders`,
			body,
			headers: key ? { 'Idempotency-Key': key } : {},
			resource: 'Video template',
			operation: OPERATION,
		})
	).body as IDataObject;
	if (!this.getNodeParameter('waitForCompletion', itemIndex, true)) return [{ json: submitted }];

	const jobId = String(submitted.jobId);
	const job = await pollJob.call(this, jobId, OPERATION);
	if (job.status === 'FAILED') {
		const error = (job.error ?? {}) as IDataObject;
		const detail = [error.code, error.message].filter(Boolean).join(': ') || 'unknown error';
		throw new NodeOperationError(this.getNode(), `Video job ${jobId} failed: ${detail}`, {
			itemIndex,
		});
	}
	if (job.status !== 'COMPLETED') {
		// E48: still running after 10 minutes is not an error; the job keeps running.
		return [
			{
				json: {
					...job,
					hint: `The video is still ${String(job.status)} after 10 min. It keeps running; check it later with Video → Get Job, then fetch the file with Video → Get Result.`,
				},
			},
		];
	}
	if (!this.getNodeParameter('download', itemIndex, true)) return [{ json: job }];

	if (!job.downloadUrl) {
		throw new NodeOperationError(
			this.getNode(),
			`Video job ${jobId} has no download link (its result may have expired)`,
			{ itemIndex },
		);
	}
	const { facts, binary } = await mp4Binary.call(
		this,
		itemIndex,
		jobId,
		await downloadFile.call(this, String(job.downloadUrl)),
	);
	return [{ json: { ...job, ...facts }, binary }];
}

export const renderOperation: ZandoviOperation = {
	value: 'render',
	name: 'Render',
	action: 'Render a video template',
	description:
		'Render a video template with variable values and a clip into an MP4, optionally waiting for the file',
	properties: [
		{
			displayName: 'Video Template Name or ID',
			name: 'videoTemplateId',
			type: 'options',
			typeOptions: { loadOptionsMethod: 'getVideoTemplates' },
			default: '',
			required: true,
			description:
				'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		},
		{
			displayName: 'Variables',
			name: 'variables',
			type: 'resourceMapper',
			noDataExpression: true,
			default: { mappingMode: 'defineBelow', value: null },
			description:
				"The value for each of the template's overlay variables; empty fields use the template default",
			typeOptions: {
				loadOptionsDependsOn: ['videoTemplateId'],
				resourceMapper: {
					resourceMapperMethod: 'getVideoTemplateVariables',
					mode: 'add',
					fieldWords: { singular: 'variable', plural: 'variables' },
					addAllFields: true,
					multiKeyMatch: false,
					supportAutoMap: false,
					noFieldsError: NO_VARIABLES_MESSAGE,
				},
			},
		},
		{
			displayName: 'Clip',
			name: 'clipSource',
			type: 'options',
			options: [
				{
					name: 'Template Default',
					value: 'default',
					description: 'Use the clip saved in the video template',
				},
				{
					name: 'Library Media',
					value: 'library',
					description: 'Pick a video from your Zandovi media library',
				},
				{
					name: 'URL',
					value: 'url',
					description: 'A public https URL; Zandovi fetches it when the render starts',
				},
				{
					name: 'Binary Field',
					value: 'binary',
					description: 'Upload the video from a binary field of the input item first',
				},
			],
			default: 'default',
			description: 'The base video the overlays are drawn on',
		},
		{
			displayName: 'Library Clip Name or ID',
			name: 'clipMediaId',
			type: 'options',
			typeOptions: { loadOptionsMethod: 'getVideoMedia' },
			default: '',
			displayOptions: { show: { clipSource: ['library'] } },
			description:
				'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
		},
		{
			displayName: 'Clip URL',
			name: 'clipUrl',
			type: 'string',
			default: '',
			placeholder: 'e.g. https://cdn.example.com/clip.mp4',
			displayOptions: { show: { clipSource: ['url'] } },
			description: 'A public https URL of the video (at most 500 MB, 10 minutes and 3840×2160)',
		},
		{
			displayName: 'Input Binary Field',
			name: 'clipBinaryProperty',
			type: 'string',
			default: 'data',
			displayOptions: { show: { clipSource: ['binary'] } },
			description: 'The name of the binary field of the input item that holds the video',
		},
		{
			displayName: 'Wait for Completion',
			name: 'waitForCompletion',
			type: 'boolean',
			default: true,
			description:
				'Whether to check the job every 5 seconds for up to 10 minutes and output the finished job, instead of returning right after submitting',
		},
		{
			displayName: 'Download',
			name: 'download',
			type: 'boolean',
			default: true,
			displayOptions: { show: { waitForCompletion: [true] } },
			description: 'Whether to download the finished MP4 into a binary field of the output item',
		},
		{
			...binaryPropertyNameProperty,
			displayOptions: { show: { waitForCompletion: [true], download: [true] } },
		},
		{
			displayName: 'Options',
			name: 'options',
			type: 'collection',
			placeholder: 'Add Option',
			default: {},
			description: 'Optional settings for the render',
			options: [
				{
					displayName: 'Idempotency Key',
					name: 'idempotencyKey',
					type: 'string',
					default: '',
					description:
						'A key that makes a repeated request return the first job without a new charge; when empty, the node derives one from the execution and item (not for a binary clip)',
				},
				{
					displayName: 'Trim End (Seconds)',
					name: 'trimEnd',
					type: 'number',
					typeOptions: { minValue: 0 },
					default: 10,
					description: "Where the clip ends, in seconds; leave out for the clip's end",
				},
				{
					displayName: 'Trim Start (Seconds)',
					name: 'trimStart',
					type: 'number',
					typeOptions: { minValue: 0 },
					default: 0,
					description: 'Where the clip starts, in seconds; replaces the template trim',
				},
			],
		},
	],
	execute,
};
