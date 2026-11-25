import type { ZandoviResource } from '../../shared/operations';
import { cancelOperation } from './cancel';
import { getJobOperation } from './getJob';
import { getResultOperation } from './getResult';
import { renderOperation } from './render';
import { uploadMediaOperation } from './uploadMedia';

export const videoResource: ZandoviResource = {
	value: 'video',
	name: 'Video',
	description:
		'Render video templates to MP4 with your own clip, follow, cancel and download render jobs, and upload video and audio media',
	operations: [
		renderOperation,
		getJobOperation,
		getResultOperation,
		cancelOperation,
		uploadMediaOperation,
	],
};
