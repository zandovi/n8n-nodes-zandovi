import type {
	IBinaryData,
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
} from 'n8n-workflow';
import { sleep } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Zandovi } from '../nodes/Zandovi/Zandovi.node';
import { videoResource } from '../nodes/Zandovi/resources/video';
import {
	getVideoMedia,
	getVideoTemplates,
	getVideoTemplateVariables,
} from '../nodes/Zandovi/resources/video/options';
import { executeItems } from '../nodes/Zandovi/shared/operations';
import { createContext, problem } from './helpers/context';
import type { FakeReply } from './helpers/context';

vi.mock('n8n-workflow', async (importOriginal) => ({
	...(await importOriginal<typeof import('n8n-workflow')>()),
	sleep: vi.fn(async () => {}),
}));

const TEMPLATE = '0192c3f0-8d6a-7b1c-9f4e-2a5b6c7d8e9f';
const JOB = '019a6b71-2f4c-7e08-9d31-5b7c2e40f118';
const MEDIA = '3f6c1a9e-2b47-4d8a-9c15-7e0b2d4f6a81';
const MP4 = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]);
const ok = (body: unknown, statusCode = 200): FakeReply => ({ statusCode, body });
const job = (status: string, extra: IDataObject = {}): IDataObject => ({
	jobId: JOB,
	status,
	...extra,
});
const done = job('COMPLETED', {
	downloadUrl: 'https://storage.example.com/out.mp4?sig=1',
	outputDurationMs: 12500,
});

beforeEach(() => vi.mocked(sleep).mockClear());

function run(options: {
	replies: FakeReply[];
	parameters: IDataObject;
	binaryItem?: Record<string, IBinaryData>;
	buffer?: Buffer;
	continueOnFail?: boolean;
	executionId?: string;
}) {
	const fake = createContext({
		replies: options.replies,
		items: [{ json: {}, binary: options.binaryItem }],
		parameters: { resource: 'video', ...options.parameters },
		continueOnFail: options.continueOnFail,
		executionId: options.executionId,
	});
	const helpers = fake.context.helpers as unknown as IDataObject;
	helpers.getBinaryDataBuffer = vi.fn(async () => options.buffer ?? MP4);
	return {
		...fake,
		result: executeItems.call(fake.context as IExecuteFunctions, [videoResource]),
	};
}

const renderParams = (extra: IDataObject = {}): IDataObject => ({
	operation: 'render',
	videoTemplateId: TEMPLATE,
	variables: { mappingMode: 'defineBelow', value: { headline: 'Summer sale', empty: '' } },
	clipSource: 'url',
	clipUrl: 'https://cdn.example.com/beach.mp4',
	options: {},
	waitForCompletion: true,
	download: true,
	binaryPropertyName: 'data',
	...extra,
});

describe('video → render (AC12.1)', () => {
	it('posts variables, the URL clip and trim, polls every 5 s, then downloads the MP4', async () => {
		const { result, calls, httpRequest } = run({
			executionId: 'exec-1',
			replies: [
				ok({ jobId: JOB, status: 'QUEUED' }, 202),
				ok(job('QUEUED')),
				ok(job('PROCESSING')),
				ok(done),
				{ statusCode: 200, body: MP4 },
			],
			parameters: renderParams({ options: { trimStart: 1, trimEnd: 8.5 } }),
		});
		const [items] = await result;
		expect(calls[0]).toMatchObject({
			method: 'POST',
			url: `https://app.zandovi.com/api/v1/video-templates/${TEMPLATE}/renders`,
			body: {
				variables: { headline: 'Summer sale', clip: 'https://cdn.example.com/beach.mp4' },
				trim: { start: 1, end: 8.5 },
			},
		});
		expect(String((calls[0].headers as IDataObject)['Idempotency-Key'])).toMatch(
			/^n8n-[0-9a-f]{64}$/,
		);
		expect(calls.slice(1, 4).map((c) => [c.method, c.url])).toEqual(
			Array(3).fill(['GET', `https://app.zandovi.com/api/v1/video-jobs/${JOB}`]),
		);
		expect(vi.mocked(sleep).mock.calls.map((c) => c[0])).toEqual([5000, 5000, 5000]);
		expect(httpRequest).toHaveBeenCalledTimes(1);
		expect(calls[4]).toMatchObject({ url: 'https://storage.example.com/out.mp4?sig=1' });
		expect(items).toHaveLength(1);
		expect(items[0].json).toMatchObject({ jobId: JOB, status: 'COMPLETED', fileSize: MP4.length });
		expect(items[0].binary?.data).toMatchObject({ mimeType: 'video/mp4' });
		expect(Buffer.from(items[0].binary!.data.data, 'base64')).toEqual(MP4);
	});

	it('does not send the API key to the download link', async () => {
		const { result, httpRequestWithAuthentication, httpRequest } = run({
			replies: [
				ok({ jobId: JOB, status: 'QUEUED' }, 202),
				ok(done),
				{ statusCode: 200, body: MP4 },
			],
			parameters: renderParams(),
		});
		await result;
		expect(httpRequestWithAuthentication).toHaveBeenCalledTimes(2);
		expect(httpRequest).toHaveBeenCalledTimes(1);
	});

	it('returns the submitted job at once when Wait for completion is off', async () => {
		const { result, calls } = run({
			replies: [ok({ jobId: JOB, status: 'QUEUED', estimatedCredits: 7 }, 202)],
			parameters: renderParams({ waitForCompletion: false }),
		});
		const [items] = await result;
		expect(calls).toHaveLength(1);
		expect(vi.mocked(sleep)).not.toHaveBeenCalled();
		expect(items[0].json).toMatchObject({ jobId: JOB, status: 'QUEUED', estimatedCredits: 7 });
		expect(items[0].binary).toBeUndefined();
	});

	it('outputs the job without a file when Download is off', async () => {
		const { result, calls } = run({
			replies: [ok({ jobId: JOB, status: 'QUEUED' }, 202), ok(done)],
			parameters: renderParams({ download: false }),
		});
		const [items] = await result;
		expect(calls).toHaveLength(2);
		expect(items[0].json).toMatchObject({ status: 'COMPLETED' });
		expect(items[0].binary).toBeUndefined();
	});

	it('E48: after 10 minutes of polling it outputs the job with a hint and does not error', async () => {
		const replies: FakeReply[] = [ok({ jobId: JOB, status: 'QUEUED' }, 202)];
		for (let poll = 0; poll < 120; poll++) replies.push(ok(job('PROCESSING')));
		const { result, calls } = run({ replies, parameters: renderParams() });
		const [items] = await result;
		expect(calls).toHaveLength(121);
		expect(items).toHaveLength(1);
		expect(items[0].json.status).toBe('PROCESSING');
		expect(String(items[0].json.hint)).toContain('Get Job');
		expect(items[0].binary).toBeUndefined();
	});

	it('fails the node with the job error when the job FAILED', async () => {
		const { result } = run({
			replies: [
				ok({ jobId: JOB, status: 'QUEUED' }, 202),
				ok(job('FAILED', { error: { code: 'RENDER_FAILED', message: 'Clip is corrupt' } })),
			],
			parameters: renderParams(),
		});
		await expect(result).rejects.toThrow(`Video job ${JOB} failed: RENDER_FAILED: Clip is corrupt`);
	});

	it('uses the library media reference as the clip and sends no trim when none is set', async () => {
		const { result, calls } = run({
			replies: [ok({ jobId: JOB, status: 'QUEUED' }, 202)],
			parameters: renderParams({
				clipSource: 'library',
				clipMediaId: MEDIA,
				waitForCompletion: false,
			}),
		});
		await result;
		expect(calls[0].body).toEqual({
			variables: { headline: 'Summer sale', clip: `zandovi://media/${MEDIA}` },
		});
	});

	it('leaves clip out when the template default is chosen, and honours a custom key', async () => {
		const { result, calls } = run({
			replies: [ok({ jobId: JOB, status: 'QUEUED' }, 202)],
			parameters: renderParams({
				clipSource: 'default',
				waitForCompletion: false,
				options: { idempotencyKey: 'order-7' },
			}),
		});
		await result;
		expect(calls[0].body).toEqual({ variables: { headline: 'Summer sale' } });
		expect((calls[0].headers as IDataObject)['Idempotency-Key']).toBe('order-7');
	});

	it('rejects a template ID that is not a UUID before any request', async () => {
		const { result, calls } = run({
			replies: [],
			parameters: renderParams({ videoTemplateId: 'nope' }),
		});
		await expect(result).rejects.toThrow('Enter a template ID (UUID)');
		expect(calls).toHaveLength(0);
	});
});

describe('video → render with a binary clip (AC12.2)', () => {
	const binary: IBinaryData = { data: '', mimeType: 'video/mp4', fileName: 'beach.mp4' };

	it('uploads create, PUT, complete, waits for READY and passes zandovi://media/{id}', async () => {
		const { result, calls, httpRequestWithAuthentication, httpRequest } = run({
			executionId: 'exec-1',
			binaryItem: { clipfile: binary },
			replies: [
				ok(
					{
						assetId: MEDIA,
						uploadUrl: 'https://storage.example.com/put?sig=2',
						uploadHeaders: { 'Content-Type': 'video/mp4', 'x-amz-meta': 'a' },
					},
					201,
				),
				{ statusCode: 200, body: '' }, // the PUT
				ok({ assetId: MEDIA, status: 'PROCESSING' }, 202),
				ok({ id: MEDIA, status: 'PROCESSING' }),
				ok({ id: MEDIA, status: 'READY' }),
				ok({ jobId: JOB, status: 'QUEUED' }, 202),
			],
			parameters: renderParams({
				clipSource: 'binary',
				clipBinaryProperty: 'clipfile',
				waitForCompletion: false,
			}),
		});
		await result;
		expect(calls[0]).toMatchObject({
			method: 'POST',
			url: 'https://app.zandovi.com/api/v1/media/uploads',
			body: {
				kind: 'video',
				filename: 'beach.mp4',
				contentType: 'video/mp4',
				sizeBytes: MP4.length,
			},
		});
		expect(calls[1]).toMatchObject({
			method: 'PUT',
			url: 'https://storage.example.com/put?sig=2',
			headers: { 'Content-Type': 'video/mp4', 'x-amz-meta': 'a' },
		});
		expect(Buffer.from(calls[1].body as Uint8Array)).toEqual(MP4);
		expect(httpRequest).toHaveBeenCalledTimes(1);
		expect(httpRequestWithAuthentication).toHaveBeenCalledTimes(5);
		expect(calls[2]).toMatchObject({
			method: 'POST',
			url: `https://app.zandovi.com/api/v1/media/${MEDIA}/complete`,
		});
		expect(calls[3].url).toBe(`https://app.zandovi.com/api/v1/media/${MEDIA}`);
		expect(calls[5].body).toMatchObject({ variables: { clip: `zandovi://media/${MEDIA}` } });
		// A retry uploads a new asset, so a derived key would collide; none is sent.
		expect((calls[5].headers as IDataObject)['Idempotency-Key']).toBeUndefined();
	});

	it('fails when the uploaded asset ends FAILED', async () => {
		const { result } = run({
			binaryItem: { clipfile: binary },
			replies: [
				ok({ assetId: MEDIA, uploadUrl: 'https://s.example.com/p', uploadHeaders: {} }, 201),
				{ statusCode: 200, body: '' },
				ok({ assetId: MEDIA, status: 'PROCESSING' }, 202),
				ok({ id: MEDIA, status: 'FAILED', errorCode: 'MEDIA_TOO_LONG' }),
			],
			parameters: renderParams({ clipSource: 'binary', clipBinaryProperty: 'clipfile' }),
		});
		await expect(result).rejects.toThrow('MEDIA_TOO_LONG');
	});

	it('fails when the item has no such binary field', async () => {
		const { result, calls } = run({
			replies: [],
			parameters: renderParams({ clipSource: 'binary', clipBinaryProperty: 'clipfile' }),
		});
		await expect(result).rejects.toThrow("no binary field 'clipfile'");
		expect(calls).toHaveLength(0);
	});

	it('fails when the storage PUT is refused', async () => {
		const { result } = run({
			binaryItem: { clipfile: binary },
			replies: [
				ok({ assetId: MEDIA, uploadUrl: 'https://s.example.com/p', uploadHeaders: {} }, 201),
				{ statusCode: 403, body: '' },
			],
			parameters: renderParams({ clipSource: 'binary', clipBinaryProperty: 'clipfile' }),
		});
		await expect(result).rejects.toThrow('storage');
	});
});

describe('video → getJob, getResult, cancel (AC12.3)', () => {
	it('getJob reads GET /video-jobs/{id}', async () => {
		const { result, calls } = run({
			replies: [ok(done)],
			parameters: { operation: 'getJob', jobId: ` ${JOB} ` },
		});
		const [items] = await result;
		expect(calls[0]).toMatchObject({
			method: 'GET',
			url: `https://app.zandovi.com/api/v1/video-jobs/${JOB}`,
		});
		expect(items[0].json).toMatchObject({ status: 'COMPLETED' });
	});

	it('getResult follows the result redirect to the MP4 and outputs it as binary', async () => {
		const { result, calls } = run({
			replies: [
				{ statusCode: 302, headers: { location: 'https://storage.example.com/x.mp4?sig=3' } },
				{ statusCode: 200, body: MP4 },
			],
			parameters: { operation: 'getResult', jobId: JOB, binaryPropertyName: 'video' },
		});
		const [items] = await result;
		expect(calls[0]).toMatchObject({
			method: 'GET',
			url: `https://app.zandovi.com/api/v1/video-jobs/${JOB}/result`,
		});
		expect(calls[1].url).toBe('https://storage.example.com/x.mp4?sig=3');
		expect(items[0].json).toMatchObject({
			jobId: JOB,
			mimeType: 'video/mp4',
			fileSize: MP4.length,
		});
		expect(items[0].binary?.video).toBeDefined();
	});

	it('getResult reports a job that has no MP4 yet', async () => {
		const { result } = run({
			replies: [
				{ statusCode: 409, body: problem(409, 'RESULT_NOT_READY', 'The video is not ready yet') },
			],
			parameters: { operation: 'getResult', jobId: JOB, binaryPropertyName: 'data' },
		});
		await expect(result).rejects.toThrow('The video is not ready yet');
	});

	it('cancel posts to /cancel and outputs the job', async () => {
		const { result, calls } = run({
			replies: [ok(job('FAILED', { error: { code: 'CANCELLED' } }))],
			parameters: { operation: 'cancel', jobId: JOB },
		});
		const [items] = await result;
		expect(calls[0]).toMatchObject({
			method: 'POST',
			url: `https://app.zandovi.com/api/v1/video-jobs/${JOB}/cancel`,
		});
		expect(items[0].json).toMatchObject({ status: 'FAILED' });
	});

	it('a missing job names the video job', async () => {
		const { result } = run({
			replies: [{ statusCode: 404, body: problem(404, 'VIDEO_JOB_NOT_FOUND', 'nf') }],
			parameters: { operation: 'getJob', jobId: JOB },
		});
		await expect(result).rejects.toThrow('Video job not found');
	});

	it('Continue On Fail turns an error into an error item', async () => {
		const { result } = run({
			continueOnFail: true,
			replies: [
				{ statusCode: 409, body: problem(409, 'VIDEO_JOB_NOT_ACTIVE', 'Job already finished') },
			],
			parameters: { operation: 'cancel', jobId: JOB },
		});
		const [items] = await result;
		expect(items[0].json).toMatchObject({
			error: 'Job already finished',
			status: 409,
			code: 'VIDEO_JOB_NOT_ACTIVE',
		});
	});
});

describe('video → uploadMedia (AC12.3)', () => {
	it('imports a URL as audio and returns the reference once READY', async () => {
		const { result, calls } = run({
			replies: [
				ok({ id: MEDIA, status: 'PROCESSING' }, 202),
				ok({ id: MEDIA, status: 'READY', kind: 'audio' }),
			],
			parameters: {
				operation: 'uploadMedia',
				source: 'url',
				kind: 'audio',
				url: 'https://cdn.example.com/song.mp3',
				waitForReady: true,
			},
		});
		const [items] = await result;
		expect(calls[0]).toMatchObject({
			method: 'POST',
			url: 'https://app.zandovi.com/api/v1/media',
			body: { url: 'https://cdn.example.com/song.mp3', kind: 'audio' },
		});
		expect(items[0].json).toMatchObject({
			id: MEDIA,
			status: 'READY',
			reference: `zandovi://media/${MEDIA}`,
		});
	});

	it('returns at once when Wait until ready is off', async () => {
		const { result, calls } = run({
			replies: [ok({ id: MEDIA, status: 'PROCESSING' }, 202)],
			parameters: {
				operation: 'uploadMedia',
				source: 'url',
				kind: 'video',
				url: 'https://cdn.example.com/a.mp4',
				waitForReady: false,
			},
		});
		const [items] = await result;
		expect(calls).toHaveLength(1);
		expect(items[0].json).toMatchObject({
			status: 'PROCESSING',
			reference: `zandovi://media/${MEDIA}`,
		});
	});

	it('uploads a binary audio file with the type its extension implies', async () => {
		const { result, calls } = run({
			binaryItem: {
				data: { data: '', mimeType: 'application/octet-stream', fileName: 'song.mp3' },
			},
			replies: [
				ok(
					{
						assetId: MEDIA,
						uploadUrl: 'https://s.example.com/p',
						uploadHeaders: { 'Content-Type': 'audio/mpeg' },
					},
					201,
				),
				{ statusCode: 200, body: '' },
				ok({ assetId: MEDIA, status: 'PROCESSING' }, 202),
				ok({ id: MEDIA, status: 'READY' }),
			],
			parameters: {
				operation: 'uploadMedia',
				source: 'binary',
				kind: 'audio',
				binaryPropertyName: 'data',
				waitForReady: true,
			},
		});
		const [items] = await result;
		expect(calls[0].body).toMatchObject({
			kind: 'audio',
			contentType: 'audio/mpeg',
			filename: 'song.mp3',
		});
		expect(items[0].json).toMatchObject({
			id: MEDIA,
			status: 'READY',
			reference: `zandovi://media/${MEDIA}`,
		});
	});

	it('refuses an audio file over 20 MB before sending anything', async () => {
		const { result, calls } = run({
			binaryItem: {
				data: { data: '', mimeType: 'audio/mpeg', fileName: 's.mp3', bytes: 21 * 1024 * 1024 },
			},
			replies: [],
			parameters: {
				operation: 'uploadMedia',
				source: 'binary',
				kind: 'audio',
				binaryPropertyName: 'data',
				waitForReady: true,
			},
		});
		await expect(result).rejects.toThrow('limit is 20 MB');
		expect(calls).toHaveLength(0);
	});
});

describe('video loadOptions and node description (AC12.1, AC12.4)', () => {
	function loadContext(replies: FakeReply[], parameters: IDataObject = {}) {
		return createContext({ replies, parameters });
	}

	it('getVideoTemplates lists every page of /video-templates', async () => {
		const page = (n: number, totalPages: number, id: string) =>
			ok({ data: [{ id, name: `Reel ${id}` }], pagination: { page: n, totalPages } });
		const { context, calls } = loadContext([page(0, 2, 'a'), page(1, 2, 'b')]);
		const options = await getVideoTemplates.call(context as unknown as ILoadOptionsFunctions);
		expect(options).toEqual([
			{ name: 'Reel a', value: 'a' },
			{ name: 'Reel b', value: 'b' },
		]);
		expect(calls[0].url).toBe('https://app.zandovi.com/api/v1/video-templates');
		expect(calls[0].qs).toEqual({ page: 0, limit: 100 });
	});

	it('getVideoTemplateVariables maps the variables except the clip', async () => {
		const { context, calls } = loadContext(
			[
				ok({
					variables: [
						{ name: 'headline', type: 'text', label: 'Headline', defaultValue: 'Summer sale' },
						{ name: 'clip', type: 'video', label: 'Clip' },
					],
				}),
			],
			{ videoTemplateId: TEMPLATE },
		);
		const mapper = await getVideoTemplateVariables.call(
			context as unknown as ILoadOptionsFunctions,
		);
		expect(calls[0].url).toBe(`https://app.zandovi.com/api/v1/video-templates/${TEMPLATE}`);
		expect(mapper.fields.map((f) => f.id)).toEqual(['headline']);
		expect(mapper.fields[0].displayName).toBe('Headline (default: Summer sale)');
	});

	it('getVideoMedia lists READY video assets', async () => {
		const { context, calls } = loadContext([
			ok({
				items: [
					{ id: 'm1', filename: 'a.mp4', status: 'READY' },
					{ id: 'm2', filename: 'b.mp4', status: 'PROCESSING' },
				],
				nextCursor: null,
			}),
		]);
		const options = await getVideoMedia.call(context as unknown as ILoadOptionsFunctions);
		expect(options).toEqual([{ name: 'a.mp4', value: 'm1' }]);
		expect(calls[0].url).toBe('https://app.zandovi.com/api/v1/media');
		expect(calls[0].qs).toMatchObject({ kind: 'video' });
	});

	it('registers the video resource, its five operations and its loaders on the node', () => {
		const node = new Zandovi();
		const resource = node.description.properties.find((p) => p.name === 'resource');
		expect(resource?.options?.map((o) => (o as { value: string }).value)).toContain('video');
		expect(videoResource.operations.map((o) => o.value)).toEqual([
			'render',
			'getJob',
			'getResult',
			'cancel',
			'uploadMedia',
		]);
		expect(Object.keys(node.methods.loadOptions)).toEqual(
			expect.arrayContaining(['getVideoTemplates', 'getVideoMedia']),
		);
		expect(Object.keys(node.methods.resourceMapping)).toContain('getVideoTemplateVariables');
		for (const operation of videoResource.operations) {
			expect(operation.description.length).toBeGreaterThan(10);
			for (const property of operation.properties) expect(property.description).toBeTruthy();
		}
	});
});
