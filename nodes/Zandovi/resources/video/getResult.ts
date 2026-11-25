import type { IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import type { ZandoviOperation } from '../../shared/operations';
import { header, zandoviError } from '../../transport/errors';
import { zandoviRequest } from '../../transport/request';
import {
	binaryPropertyNameProperty,
	downloadFile,
	jobIdOf,
	jobIdProperty,
	jobPath,
	mp4Binary,
} from './job';

export const getResultOperation: ZandoviOperation = {
	value: 'getResult',
	name: 'Get Result',
	action: 'Get the MP4 of a video render job',
	description: "Download a completed video render job's MP4 file as binary data",
	properties: [jobIdProperty, binaryPropertyNameProperty],
	async execute(this: IExecuteFunctions, itemIndex: number): Promise<INodeExecutionData[]> {
		const jobId = jobIdOf.call(this, itemIndex);
		// The API answers 302 with a fresh presigned link; the node reads it and downloads it itself.
		const response = await zandoviRequest.call(this, {
			method: 'GET',
			path: jobPath(jobId, '/result'),
			acceptRedirect: true,
			resource: 'Video job',
			operation: 'Video → Get Result',
		});
		const location = header(response.headers, 'location');
		if (!location) {
			throw zandoviError(this.getNode(), {
				message: `Zandovi returned no download link for video job ${jobId}`,
				status: response.statusCode,
				code: 'NO_DOWNLOAD_LINK',
			});
		}
		const bytes = await downloadFile.call(this, location);
		const { facts, binary } = await mp4Binary.call(this, itemIndex, jobId, bytes);
		return [{ json: { jobId, ...facts }, binary }];
	},
};
