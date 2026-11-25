import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import type { ZandoviOperation } from '../../shared/operations';
import { zandoviRequest } from '../../transport/request';
import { jobIdOf, jobIdProperty, jobPath } from './job';

export const cancelOperation: ZandoviOperation = {
	value: 'cancel',
	name: 'Cancel',
	action: 'Cancel a video render job',
	description: 'Stop a queued or running video render job and refund its credits',
	properties: [jobIdProperty],
	async execute(this: IExecuteFunctions, itemIndex: number): Promise<INodeExecutionData[]> {
		const response = await zandoviRequest.call(this, {
			method: 'POST',
			path: jobPath(jobIdOf.call(this, itemIndex), '/cancel'),
			resource: 'Video job',
			operation: 'Video → Cancel',
		});
		return [{ json: response.body as IDataObject }];
	},
};
