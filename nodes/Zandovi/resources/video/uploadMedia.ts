import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import type { ZandoviOperation } from '../../shared/operations';
import { zandoviRequest } from '../../transport/request';
import type { MediaKind } from './media';
import { mediaReference, uploadBinary, waitForReady } from './media';

const OPERATION = 'Video → Upload Media';

export const uploadMediaOperation: ZandoviOperation = {
	value: 'uploadMedia',
	name: 'Upload Media',
	action: 'Upload a video or audio file',
	description:
		'Upload a video or audio file from a binary field or a URL into the media library and return its zandovi://media reference',
	properties: [
		{
			displayName: 'Kind',
			name: 'kind',
			type: 'options',
			options: [
				{ name: 'Video', value: 'video', description: 'MP4, MOV or WebM, up to 500 MB' },
				{ name: 'Audio', value: 'audio', description: 'MP3, M4A or WAV, up to 20 MB' },
			],
			default: 'video',
			description: 'The kind of file to upload',
		},
		{
			displayName: 'Source',
			name: 'source',
			type: 'options',
			options: [
				{
					name: 'Binary File',
					value: 'binary',
					description: 'Read the file from a binary field of the input item',
				},
				{ name: 'URL', value: 'url', description: 'Let Zandovi download the file from a URL' },
			],
			default: 'binary',
			description: 'Where the file comes from',
		},
		{
			displayName: 'Input Binary Field',
			name: 'binaryPropertyName',
			type: 'string',
			default: 'data',
			displayOptions: { show: { source: ['binary'] } },
			description: 'The name of the binary field of the input item that holds the file',
		},
		{
			displayName: 'File URL',
			name: 'url',
			type: 'string',
			default: '',
			displayOptions: { show: { source: ['url'] } },
			description: 'A public https URL Zandovi downloads the file from',
		},
		{
			displayName: 'Wait Until Ready',
			name: 'waitForReady',
			type: 'boolean',
			default: true,
			description:
				'Whether to wait until Zandovi has processed the file (up to 10 minutes) and output the finished asset',
		},
	],
	async execute(this: IExecuteFunctions, itemIndex: number): Promise<INodeExecutionData[]> {
		const kind = this.getNodeParameter('kind', itemIndex, 'video') as MediaKind;
		const source = this.getNodeParameter('source', itemIndex, 'binary') as string;
		const wait = this.getNodeParameter('waitForReady', itemIndex, true) as boolean;

		let asset: IDataObject;
		if (source === 'url') {
			const url = this.getNodeParameter('url', itemIndex) as string;
			asset = (
				await zandoviRequest.call(this, {
					method: 'POST',
					path: '/media',
					body: { url, kind },
					resource: 'Media',
					operation: OPERATION,
				})
			).body as IDataObject;
		} else {
			const field = this.getNodeParameter('binaryPropertyName', itemIndex, 'data') as string;
			const { id, status } = await uploadBinary.call(this, itemIndex, field, kind, OPERATION);
			asset = { id, status };
		}
		const id = String(asset.id);
		if (wait && asset.status !== 'READY') asset = await waitForReady.call(this, id, OPERATION);
		return [{ json: { ...asset, reference: mediaReference(id) } }];
	},
};
