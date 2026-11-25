import type { IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import type { ZandoviOperation } from '../../shared/operations';
import { getJob, jobIdOf, jobIdProperty } from './job';

export const getJobOperation: ZandoviOperation = {
	value: 'getJob',
	name: 'Get Job',
	action: 'Get a video render job',
	description: "Read a video render job's status, progress and download link",
	properties: [jobIdProperty],
	async execute(this: IExecuteFunctions, itemIndex: number): Promise<INodeExecutionData[]> {
		return [{ json: await getJob.call(this, jobIdOf.call(this, itemIndex), 'Video → Get Job') }];
	},
};
