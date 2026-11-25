import type {
	ILoadOptionsFunctions,
	INodePropertyOptions,
	ResourceMapperFields,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { isLastPage, isUuid, listPage, TEMPLATE_ID_MESSAGE } from '../../shared/templateLocator';
import type { VariableInfo } from '../../shared/variablesMapper';
import { NO_VARIABLES_MESSAGE, variableFields } from '../../shared/variablesMapper';
import { zandoviRequest } from '../../transport/request';

/** Every video template the key can see, for the Video Template dropdown (R8 AC8.1). */
export async function getVideoTemplates(
	this: ILoadOptionsFunctions,
): Promise<INodePropertyOptions[]> {
	const options: INodePropertyOptions[] = [];
	for (let page = 0; ; page++) {
		const result = await listPage.call(this, '/video-templates', page, {
			resource: 'Video template',
			operation: 'listing video templates',
		});
		for (const template of result.data)
			options.push({ name: String(template.name), value: String(template.id) });
		if (isLastPage(result)) return options;
	}
}

/** The READY video assets of the media library, for the Clip picker. */
export async function getVideoMedia(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
	const options: INodePropertyOptions[] = [];
	let cursor: string | undefined;
	do {
		const response = await zandoviRequest.call(this, {
			method: 'GET',
			path: '/media',
			qs: { kind: 'video', limit: 100, ...(cursor ? { cursor } : {}) },
			resource: 'Media',
			operation: 'listing media',
		});
		const page = response.body as {
			items?: Array<{ id: string; filename?: string; status?: string }>;
			nextCursor?: string | null;
		};
		for (const asset of page.items ?? [])
			if (asset.status === 'READY')
				options.push({ name: asset.filename ?? asset.id, value: asset.id });
		cursor = page.nextCursor ?? undefined;
	} while (cursor);
	return options;
}

/** The Variables mapper's fields for the chosen video template; the clip has its own field. */
export async function getVideoTemplateVariables(
	this: ILoadOptionsFunctions,
): Promise<ResourceMapperFields> {
	const templateId = String(this.getNodeParameter('videoTemplateId', ''));
	if (!isUuid(templateId)) throw new NodeOperationError(this.getNode(), TEMPLATE_ID_MESSAGE);
	const response = await zandoviRequest.call(this, {
		method: 'GET',
		path: `/video-templates/${templateId}`,
		resource: 'Video template',
		operation: 'loading video template variables',
	});
	const { variables } = response.body as { variables?: VariableInfo[] };
	const fields = variableFields((variables ?? []).filter((variable) => variable.name !== 'clip'));
	return fields.length > 0 ? { fields } : { fields, emptyFieldsNotice: NO_VARIABLES_MESSAGE };
}
