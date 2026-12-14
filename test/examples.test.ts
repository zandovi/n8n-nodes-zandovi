import type { INodeProperties } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { Zandovi } from '../nodes/Zandovi/Zandovi.node';
import certificateExample from '../examples/certificate-pdf-from-sheets.json';
import couponExample from '../examples/coupon-per-new-customer.json';
import ogExample from '../examples/og-image-per-blog-post.json';
import christmasCardsExample from '../examples/christmas-cards-clients-employees.json';
import voucherExample from '../examples/christmas-gift-vouchers.json';
import cardFormExample from '../examples/christmas-card-web-form.json';
import assistantExample from '../examples/ai-design-assistant-chat.json';
import socialExample from '../examples/instagram-facebook-daily-post.json';
import celebrationsExample from '../examples/team-celebrations-slack.json';
import couponBatchExample from '../examples/coupon-batch-demo.json';
import couponBatchCsv from '../examples/coupon-batch-demo.csv?raw';
import readme from '../README.md?raw';

const ZANDOVI_TYPE = '@zandovi/n8n-nodes-zandovi.zandovi';
const BUILT_IN_TYPES = new Set([
	'n8n-nodes-base.rssFeedReadTrigger',
	'n8n-nodes-base.stripeTrigger',
	'n8n-nodes-base.googleSheetsTrigger',
	'n8n-nodes-base.gmail',
	'n8n-nodes-base.googleDrive',
	'n8n-nodes-base.set',
	'n8n-nodes-base.httpRequest',
	'n8n-nodes-base.stickyNote',
]);

interface WorkflowNode {
	name: string;
	type: string;
	typeVersion: number;
	position: [number, number];
	parameters: Record<string, unknown>;
	credentials?: unknown;
}
interface Workflow {
	name: string;
	nodes: WorkflowNode[];
	connections: Record<string, { main: Array<Array<{ node: string }>> }>;
}

const EXAMPLES = [
	'og-image-per-blog-post.json',
	'coupon-per-new-customer.json',
	'certificate-pdf-from-sheets.json',
];
const SOURCES: Record<string, unknown> = {
	'og-image-per-blog-post.json': ogExample,
	'coupon-per-new-customer.json': couponExample,
	'certificate-pdf-from-sheets.json': certificateExample,
};

function load(file: string): Workflow {
	return SOURCES[file] as Workflow;
}

const properties = new Zandovi().description.properties;

/** The node's properties that are shown for a resource and operation (the Resource and Operation selectors always are). */
function propertiesFor(resource: string, operation: string): INodeProperties[] {
	return properties.filter((property) => {
		const show = property.displayOptions?.show ?? {};
		if (show.resource && !show.resource.includes(resource)) return false;
		if (show.operation && !show.operation.includes(operation)) return false;
		return true;
	});
}

function stickyText(workflow: Workflow): string {
	return workflow.nodes
		.filter((node) => node.type === 'n8n-nodes-base.stickyNote')
		.map((node) => String(node.parameters.content))
		.join('\n');
}

/** The only repository a mirrored file may name, and the hosts it may mention. */
const PUBLIC_REPOSITORY = 'zandovi/n8n-nodes-zandovi';
const ALLOWED_HOSTS = [
	'zandovi.com',
	'n8n.io',
	'npmjs.com',
	'github.com',
	'example.com',
	'localhost',
	// Public services the scenario examples call.
	'resend.com',
	'facebook.com',
];
const REPOSITORY_WORDS = new Set(['the', 'a', 'an', 'public', 'source', 'this', 'its', 'your', 'same', 'git', 'github']);

/** Repository and host references in a mirrored file that are not on the allowlist above. */
function foreignReferences(text: string): string[] {
	const found: string[] = [];
	const allowedHost = (host: string) =>
		ALLOWED_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
	for (const [, host] of text.matchAll(/\b(?:https?|git|ssh):\/\/(?:[^@/\s]+@)?([^/:\s`'")\\]+)/gi)) {
		if (!allowedHost(host.toLowerCase())) found.push(host);
	}
	for (const [host] of text.matchAll(/\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|dev|app|cloud|sh|ai|eu|pl|de)\b/gi)) {
		if (!allowedHost(host.toLowerCase())) found.push(host);
	}
	for (const [, slug] of text.matchAll(/github\.com[/:]([\w.-]+\/[\w.-]+)/gi)) {
		if (slug.replace(/\.git$/, '') !== PUBLIC_REPOSITORY) found.push(slug);
	}
	for (const [, before, after] of text.matchAll(/(\S+)\s+repo(?:sitory|sitories|s)?\b(?:'s)?(?:\s+(\S+))?/gi)) {
		const word = before.replace(/[`'"*_()[\]]/g, '').toLowerCase();
		if (!REPOSITORY_WORDS.has(word) && word !== PUBLIC_REPOSITORY) found.push(before);
		const next = (after ?? '').replace(/[`'"*()[\],.:;]+$|^[`'"*()[\]]+/g, '');
		if (/[/-]/.test(next) && !/\.\w+$/.test(next) && next !== PUBLIC_REPOSITORY) found.push(next);
	}
	return found;
}

describe('foreign reference detector', () => {
	it('accepts the public repository and the allowed hosts', () => {
		expect(
			foreignReferences(
				'the public repository is `zandovi/n8n-nodes-zandovi` at https://github.com/zandovi/n8n-nodes-zandovi; see https://mcp.zandovi.com/mcp and creators.n8n.io',
			),
		).toEqual([]);
	});

	it.each([
		'see the acme-infra repo for the manifests',
		'deployed from the repository acme/cluster-config',
		'https://github.com/acme/private-monorepo',
		'git@github.com:acme/private-monorepo.git',
		'dashboards live on grafana.acme-hosting.net',
		'https://metrics.internal.example.org/d/abc',
	])('flags %s', (text) => {
		expect(foreignReferences(text)).not.toEqual([]);
	});
});

describe.each(EXAMPLES)('example workflow %s (AC9.2, AC9.3, D-T9.2)', (file) => {
	it('exists and uses only the Zandovi node and built-in n8n nodes, with no credentials set', () => {
		const workflow = load(file);
		for (const node of workflow.nodes) {
			expect(
				node.type === ZANDOVI_TYPE || BUILT_IN_TYPES.has(node.type),
				`${node.name}: ${node.type}`,
			).toBe(true);
			expect(node.credentials, `${node.name} ships without credentials (E38)`).toBeUndefined();
		}
		const names = workflow.nodes.map((node) => node.name);
		expect(new Set(names).size).toBe(names.length);
	});

	it('connects only nodes that exist', () => {
		const workflow = load(file);
		const names = new Set(workflow.nodes.map((node) => node.name));
		for (const [from, connection] of Object.entries(workflow.connections)) {
			expect(names.has(from), from).toBe(true);
			for (const target of connection.main.flat())
				expect(names.has(target.node), target.node).toBe(true);
		}
	});

	it('gives every Zandovi node only parameters its operation defines, with valid option values', () => {
		const workflow = load(file);
		const zandoviNodes = workflow.nodes.filter((node) => node.type === ZANDOVI_TYPE);
		expect(zandoviNodes.length).toBeGreaterThan(0);
		for (const node of zandoviNodes) {
			expect(node.typeVersion).toBe(1);
			const { resource, operation } = node.parameters as { resource: string; operation: string };
			const defined = propertiesFor(resource, operation);
			const resourceProperty = properties.find((property) => property.name === 'resource');
			expect(
				resourceProperty?.options?.map((option) => (option as { value: string }).value),
			).toContain(resource);
			const operationProperty = properties.find(
				(property) =>
					property.name === 'operation' &&
					property.displayOptions?.show?.resource?.includes(resource),
			);
			expect(
				operationProperty?.options?.map((option) => (option as { value: string }).value),
				`${node.name} operation`,
			).toContain(operation);
			for (const [name, value] of Object.entries(node.parameters)) {
				const property = defined.find((candidate) => candidate.name === name);
				expect(property, `${node.name}: unknown parameter ${name}`).toBeDefined();
				if (property?.type === 'options' && property.options) {
					expect(
						property.options?.map((option) => (option as { value: unknown }).value),
						`${node.name}.${name}`,
					).toContain(value);
				}
				if (property?.type === 'collection') {
					const known = (property.options ?? []).map((option) => (option as { name: string }).name);
					for (const key of Object.keys(value as object)) {
						expect(known, `${node.name}.${name}.${key}`).toContain(key);
					}
				}
			}
			// Every required parameter of the operation is present.
			for (const property of defined) {
				const shown = Object.entries(property.displayOptions?.show ?? {}).every(
					([key, allowed]) =>
						key === 'resource' ||
						key === 'operation' ||
						key.startsWith('/') ||
						(allowed as unknown[]).includes(node.parameters[key]),
				);
				if (
					shown &&
					property.required &&
					property.type !== 'resourceMapper' &&
					property.type !== 'resourceLocator'
				) {
					expect(
						node.parameters[property.name],
						`${node.name} sets ${property.name}`,
					).toBeDefined();
				}
			}
		}
	});

	it('carries sticky notes naming the API key scopes and the starter', () => {
		const text = stickyText(load(file));
		expect(text).toMatch(/scopes?/i);
		expect(text).toMatch(/templates:read/);
		expect(text).toMatch(/\brender\b/);
		expect(text).toMatch(/starter-variables/);
	});

	it('names no repository but the public one and no host off the allowlist', () => {
		const text = JSON.stringify(load(file), null, 1).replace(/\\n/g, '\n');
		expect(foreignReferences(text)).toEqual([]);
	});
});

const STARTERS: Record<string, string> = {
	'og-image-per-blog-post.json': 'open-graph-starter-variables',
	'coupon-per-new-customer.json': 'coupon-starter-variables',
	'certificate-pdf-from-sheets.json': 'certificate-starter-variables',
};

function generateNodeOf(workflow: Workflow): WorkflowNode {
	return workflow.nodes.find(
		(node) => node.type === ZANDOVI_TYPE && node.parameters.operation === 'generate',
	)!;
}

/** The nodes whose main output feeds the named node. */
function sourcesOf(workflow: Workflow, name: string): WorkflowNode[] {
	const sources = Object.entries(workflow.connections)
		.filter(([, connection]) => connection.main.flat().some((target) => target.node === name))
		.map(([from]) => from);
	return workflow.nodes.filter((node) => sources.includes(node.name));
}

describe.each(EXAMPLES)('example %s keeps its Variables mapping through setup (G1)', (file) => {
	it('feeds Generate from a Create From Library node for its starter, with Reuse Existing Copy on', () => {
		const workflow = load(file);
		const generate = generateNodeOf(workflow);
		const sources = sourcesOf(workflow, generate.name);
		expect(sources).toHaveLength(1);
		expect(sources[0].type).toBe(ZANDOVI_TYPE);
		expect(sources[0].parameters).toMatchObject({
			resource: 'template',
			operation: 'createFromLibrary',
			libraryTemplateId: STARTERS[file],
			reuseExisting: true,
		});
	});

	it("takes Template By ID from the copy's id, so the user never edits the field the mapper depends on", () => {
		const generate = generateNodeOf(load(file));
		expect(generate.parameters.templateId).toEqual({
			__rl: true,
			mode: 'id',
			value: '={{ $json.id }}',
		});
		const variables = (generate.parameters.variables as { value: Record<string, string> }).value;
		expect(Object.keys(variables).length).toBeGreaterThan(0);
		// $json in Generate is the template copy, so trigger data must be read by node name.
		for (const [name, value] of Object.entries(variables)) {
			expect(value, `${name} reads the trigger, not the template copy`).not.toMatch(/\$json\b/);
		}
	});

	it('does not tell the user to paste a template ID', () => {
		expect(stickyText(load(file))).not.toMatch(/paste|template'?s? ID into/i);
	});
});

describe('example specifics (AC9.2, AC9.3)', () => {
	it('og-image: RSS trigger, Share Link generate with the OG variables, a write-back node, expiry warning', () => {
		const workflow = load('og-image-per-blog-post.json');
		expect(workflow.nodes.map((node) => node.type)).toContain('n8n-nodes-base.rssFeedReadTrigger');
		const generate = generateNodeOf(workflow);
		expect(generate.parameters).toMatchObject({
			resource: 'template',
			operation: 'generate',
			delivery: 'link',
		});
		const variables = (generate.parameters.variables as { value: Record<string, string> }).value;
		expect(Object.keys(variables)).toEqual(
			expect.arrayContaining(['og_title', 'og_subtitle', 'author_name', 'site_name']),
		);
		expect(
			workflow.nodes.some(
				(node) => node.type === 'n8n-nodes-base.set' || node.type === 'n8n-nodes-base.httpRequest',
			),
		).toBe(true);
		expect(stickyText(workflow)).toMatch(/at most 7 days on the free plan/);
		expect(stickyText(workflow)).not.toMatch(/7 days by default/);
		expect(stickyText(workflow)).toContain('open-graph-starter-variables');
	});

	it('coupon: Stripe customer.created, Create From Library with reuse on, binary generate with the QR variable, Gmail attachment', () => {
		const workflow = load('coupon-per-new-customer.json');
		const stripe = workflow.nodes.find((node) => node.type === 'n8n-nodes-base.stripeTrigger')!;
		expect(stripe.parameters.events).toEqual(['customer.created']);
		const library = workflow.nodes.find(
			(node) => node.type === ZANDOVI_TYPE && node.parameters.operation === 'createFromLibrary',
		)!;
		expect(library.parameters).toMatchObject({
			libraryTemplateId: 'coupon-starter-variables',
			reuseExisting: true,
		});
		const generate = workflow.nodes.find(
			(node) => node.type === ZANDOVI_TYPE && node.parameters.operation === 'generate',
		)!;
		expect(generate.parameters.delivery).toBe('binary');
		expect(Object.keys((generate.parameters.variables as { value: object }).value)).toContain(
			'redeem_url',
		);
		const gmail = workflow.nodes.find((node) => node.type === 'n8n-nodes-base.gmail')!;
		expect(JSON.stringify(gmail.parameters)).toContain(
			String(generate.parameters.binaryPropertyName),
		);
		expect(workflow.connections['Stripe Trigger'].main[0][0].node).toBe(library.name);
		expect(workflow.connections[library.name].main[0][0].node).toBe(generate.name);
		expect(workflow.connections[generate.name].main[0][0].node).toBe(gmail.name);
		expect(stickyText(workflow)).toContain('templates:write');
	});

	it('certificate: Sheets rowAdded, PDF generate named from the recipient, Gmail and Drive both fed', () => {
		const workflow = load('certificate-pdf-from-sheets.json');
		const trigger = workflow.nodes.find(
			(node) => node.type === 'n8n-nodes-base.googleSheetsTrigger',
		)!;
		expect(trigger.parameters.event).toBe('rowAdded');
		const generate = generateNodeOf(workflow);
		expect(generate.parameters).toMatchObject({ operation: 'generate', format: 'pdf' });
		const options = generate.parameters.options as { fileName: string };
		// The recipient's name, trimmed, with a non-empty fallback when the cell is empty or blank.
		const fileName = /^=\{\{ \(String\(\$\('Google Sheets Trigger'\)\.item\.json\['Recipient Name'\] \?\? ''\)\.trim\(\) \|\| '([^']+)'\) \+ ' certificate' \}\}$/.exec(
			options.fileName,
		);
		expect(fileName, options.fileName).not.toBeNull();
		expect(fileName![1].trim()).not.toBe('');
		const targets = workflow.connections[generate.name].main[0].map((target) => target.node);
		const types = workflow.nodes
			.filter((node) => targets.includes(node.name))
			.map((node) => node.type);
		expect(types.sort()).toEqual(['n8n-nodes-base.gmail', 'n8n-nodes-base.googleDrive']);
	});
});

describe('README example workflows (D-T9.3)', () => {
	it('links the three files and says the n8n.io links come after verification', () => {
		expect(readme).not.toContain('<!-- section: Example workflows -->');
		for (const file of EXAMPLES) expect(readme).toContain(`examples/${file}`);
		expect(readme).toMatch(/n8n\.io template links are added after/i);
	});

	it('names no repository but the public one and no host off the allowlist', () => {
		expect(foreignReferences(readme)).toEqual([]);
	});
});

describe('README accuracy (QA pass 2)', () => {
	const paragraphs = readme.split(/\n\s*\n/);
	const section = (heading: string) => {
		const start = readme.indexOf(`\n${heading}\n`);
		const end = readme.indexOf('\n## ', start + heading.length + 2);
		return readme.slice(start, end < 0 ? undefined : end);
	};

	it('qualifies every free or same-run Retry On Fail statement for AI Agent 2.x tool calls (D-T14.4)', () => {
		const retryClaims = paragraphs.filter(
			(paragraph) =>
				/Retry On Fail/.test(paragraph) &&
				/free|same run|charges once|charged once|not charge/i.test(paragraph),
		);
		expect(retryClaims.length).toBeGreaterThanOrEqual(3);
		for (const paragraph of retryClaims)
			expect(paragraph).toMatch(/AI Agent.*\b2\.x\b.*new run index.*(render|submit)s? .*again/s);
	});

	it('keeps Wait for Completion on inside Loop Over Items, because two batch jobs may run at once (D-T14.3)', () => {
		const batch = section('## Batch Job operations');
		expect(batch).toMatch(
			/Loop Over Items[^\n]*keep \*\*Wait for Completion\*\* on[^\n]*two batch jobs[^\n]*third/,
		);
	});

	it('says a project shared by another member cannot receive a library copy (D-T14.5)', () => {
		const library = section('### Create From Library');
		expect(library).toMatch(/your own projects/);
		expect(library).toMatch(/shared by another member.*`403`/);
	});
});

/** Scenario examples: Christmas cards, vouchers, a card form, an AI assistant, social posting and Slack celebrations. */
const ZANDOVI_TOOL_TYPE = '@zandovi/n8n-nodes-zandovi.zandoviTool';
const SCENARIO_TYPES = new Set([
	...BUILT_IN_TYPES,
	'n8n-nodes-base.manualTrigger',
	'n8n-nodes-base.scheduleTrigger',
	'n8n-nodes-base.formTrigger',
	'n8n-nodes-base.form',
	'n8n-nodes-base.googleSheets',
	'n8n-nodes-base.filter',
	'n8n-nodes-base.code',
	'n8n-nodes-base.switch',
	'n8n-nodes-base.emailSend',
	'n8n-nodes-base.extractFromFile',
	'n8n-nodes-base.facebookGraphApi',
	'n8n-nodes-base.wait',
	'n8n-nodes-base.slack',
	'n8n-nodes-base.compression',
	'@n8n/n8n-nodes-langchain.chatTrigger',
	'@n8n/n8n-nodes-langchain.agent',
	'@n8n/n8n-nodes-langchain.lmChatAnthropic',
	'@n8n/n8n-nodes-langchain.memoryBufferWindow',
]);
const SCENARIOS: Record<string, unknown> = {
	'christmas-cards-clients-employees.json': christmasCardsExample,
	'christmas-gift-vouchers.json': voucherExample,
	'christmas-card-web-form.json': cardFormExample,
	'ai-design-assistant-chat.json': assistantExample,
	'instagram-facebook-daily-post.json': socialExample,
	'team-celebrations-slack.json': celebrationsExample,
	'coupon-batch-demo.json': couponBatchExample,
};
/** Parameters n8n adds to a node used as an AI Agent tool. */
const TOOL_PARAMETERS = new Set(['descriptionType', 'toolDescription']);

type Connections = Record<string, Record<string, Array<Array<{ node: string }>>>>;

describe.each(Object.keys(SCENARIOS))('scenario example %s', (file) => {
	const workflow = SCENARIOS[file] as Workflow;
	const zandoviNodes = workflow.nodes.filter(
		(node) => node.type === ZANDOVI_TYPE || node.type === ZANDOVI_TOOL_TYPE,
	);

	it('uses only the Zandovi node and built-in n8n nodes, with no credentials and unique names', () => {
		for (const node of workflow.nodes) {
			expect(
				node.type === ZANDOVI_TYPE || node.type === ZANDOVI_TOOL_TYPE || SCENARIO_TYPES.has(node.type),
				`${node.name}: ${node.type}`,
			).toBe(true);
			expect(node.credentials, `${node.name} ships without credentials`).toBeUndefined();
		}
		const names = workflow.nodes.map((node) => node.name);
		expect(new Set(names).size).toBe(names.length);
	});

	it('connects only nodes that exist, and every non-sticky node is connected', () => {
		const names = new Set(workflow.nodes.map((node) => node.name));
		const connected = new Set<string>();
		for (const [from, kinds] of Object.entries(workflow.connections as unknown as Connections)) {
			expect(names.has(from), from).toBe(true);
			connected.add(from);
			for (const target of Object.values(kinds).flat(2)) {
				expect(names.has(target.node), target.node).toBe(true);
				connected.add(target.node);
			}
		}
		for (const node of workflow.nodes) {
			if (node.type !== 'n8n-nodes-base.stickyNote') expect(connected.has(node.name), node.name).toBe(true);
		}
	});

	it('gives every Zandovi node only parameters its operation defines, with valid option values', () => {
		expect(zandoviNodes.length).toBeGreaterThan(0);
		for (const node of zandoviNodes) {
			expect(node.typeVersion).toBe(1);
			const { resource, operation } = node.parameters as { resource: string; operation: string };
			const defined = propertiesFor(resource, operation);
			for (const [name, value] of Object.entries(node.parameters)) {
				if (node.type === ZANDOVI_TOOL_TYPE && TOOL_PARAMETERS.has(name)) continue;
				const property = defined.find((candidate) => candidate.name === name);
				expect(property, `${node.name}: unknown parameter ${name}`).toBeDefined();
				if (property?.type === 'options' && property.options && !String(value).startsWith('=')) {
					expect(
						property.options.map((option) => (option as { value: unknown }).value),
						`${node.name}.${name}`,
					).toContain(value);
				}
				if (property?.type === 'collection') {
					const known = (property.options ?? []).map((option) => (option as { name: string }).name);
					for (const key of Object.keys(value as object)) expect(known, `${node.name}.${name}.${key}`).toContain(key);
				}
			}
		}
	});

	it('renders a library copy by ID in every Generate, so no user has to pick or build a template', () => {
		for (const node of zandoviNodes.filter((candidate) => candidate.parameters.operation === 'generate')) {
			const templateId = node.parameters.templateId as { mode: string; value: string };
			expect(templateId.mode, node.name).toBe('id');
			expect(templateId.value, node.name).toMatch(/^=\{\{.*\}\}$/s);
			expect(node.parameters.variablesInput, node.name).toBe('json');
		}
	});

	it('carries sticky notes naming the API key scopes', () => {
		const text = stickyText(workflow);
		expect(text).toMatch(/templates:read/);
		expect(text).toMatch(/\brender\b/);
		if (zandoviNodes.some((node) => node.parameters.operation === 'createFromLibrary'))
			expect(text).toMatch(/templates:write/);
	});

	it('names no repository but the public one and no host off the allowlist', () => {
		const text = JSON.stringify(workflow, null, 1).replace(/\\n/g, '\n');
		expect(foreignReferences(text)).toEqual([]);
	});
});

describe('scenario example specifics', () => {
	it('Christmas cards: library copies run once, test mode skips the sheet write-back, all senders converge', () => {
		const workflow = christmasCardsExample as unknown as Workflow;
		const copies = workflow.nodes.filter((node) => node.parameters.operation === 'createFromLibrary');
		expect(copies.map((node) => node.parameters.libraryTemplateId).sort()).toEqual([
			'christmas-little-tree',
			'christmas-ornament-trio',
		]);
		for (const node of copies) expect((node as { executeOnce?: boolean }).executeOnce).toBe(true);
		const connections = workflow.connections as unknown as Connections;
		for (const sender of ['Send with Gmail', 'Send with SMTP', 'Send with Resend'])
			expect(connections[sender].main[0][0].node).toBe('Skip in test mode');
		expect(connections['Skip in test mode'].main[0][0].node).toBe('Mark as sent');
	});

	it('Gift vouchers: codes are written to the sheet before the voucher is rendered and sent', () => {
		const connections = (voucherExample as unknown as Workflow).connections as unknown as Connections;
		expect(connections['Assign codes'].main[0][0].node).toBe('Save codes to sheet');
		expect(connections['Save codes to sheet'].main[0][0].node).toBe('Render voucher');
	});

	it('Slack celebrations: the library Team Celebration Card is copied once and rendered by ID with JSON variables', () => {
		const workflow = celebrationsExample as unknown as Workflow;
		const copy = workflow.nodes.find((node) => node.name === 'Card template')! as WorkflowNode & { executeOnce?: boolean };
		expect(copy.parameters).toMatchObject({
			resource: 'template',
			operation: 'createFromLibrary',
			libraryTemplateId: 'birthday-team-celebration',
			reuseExisting: true,
		});
		expect(copy.executeOnce).toBe(true);
		const connections = workflow.connections as unknown as Connections;
		expect(connections['Settings'].main[0][0].node).toBe('Card template');
		expect(connections['Card template'].main[0][0].node).toBe('Employees');
		const code = workflow.nodes.find((node) => node.name === 'Who celebrates today')!;
		expect(String(code.parameters.jsCode)).toContain("$('Card template').first().json.id");
		const render = workflow.nodes.find((node) => node.name === 'Render card')!;
		expect(render.parameters).toMatchObject({
			templateId: { __rl: true, mode: 'id', value: '={{ $json.templateId }}' },
			variablesInput: 'json',
		});
	});

	it('Coupon batch demo: Zandovi is the only credential, both rows go into one PNG batch job named by coupon code', () => {
		const workflow = couponBatchExample as unknown as Workflow;
		// Nothing but the Zandovi node needs an account, so a reader can run it with one credential.
		expect(workflow.nodes.map((node) => node.type).sort()).toEqual(
			[
				'n8n-nodes-base.manualTrigger',
				ZANDOVI_TYPE,
				'n8n-nodes-base.code',
				ZANDOVI_TYPE,
				ZANDOVI_TYPE,
				'n8n-nodes-base.httpRequest',
				'n8n-nodes-base.compression',
				'n8n-nodes-base.stickyNote',
				'n8n-nodes-base.stickyNote',
				'n8n-nodes-base.stickyNote',
			].sort(),
		);
		expect(workflow.nodes.find((node) => node.type === 'n8n-nodes-base.httpRequest')!.parameters.authentication).toBeUndefined();
		const copy = workflow.nodes.find((node) => node.name === 'Coupon template')! as WorkflowNode & { executeOnce?: boolean };
		expect(copy.parameters).toMatchObject({
			operation: 'createFromLibrary',
			libraryTemplateId: 'ecom-store-coupon-percentage',
			reuseExisting: true,
		});
		expect(copy.executeOnce).toBe(true);
		const submit = workflow.nodes.find((node) => node.name === 'Render both coupons')!;
		expect(submit.parameters).toMatchObject({
			resource: 'batchJob',
			operation: 'submit',
			templateId: { __rl: true, mode: 'id', value: '={{ $json.templateId }}' },
			variablesInput: 'json',
			variablesJson: '={{ $json.variables }}',
			format: 'png',
			waitForCompletion: true,
			options: { filenamePattern: '{coupon_code}' },
		});
		const chain = ['Run the demo', 'Coupon template', 'Two customers', 'Render both coupons', 'Get ZIP link', 'Download ZIP', 'Unzip coupons'];
		const connections = workflow.connections as unknown as Connections;
		chain.slice(0, -1).forEach((name, index) => expect(connections[name].main[0][0].node).toBe(chain[index + 1]));
		expect(stickyText(workflow)).toMatch(/expires after about an hour/);
		expect(stickyText(workflow)).toMatch(/cannot be redeemed/);
	});

	it('Coupon batch demo: the rows in the Code node and the CSV fixture use exactly the variables of the starter', () => {
		// The variables of the `ecom-store-coupon-percentage` library starter.
		const starterVariables = ['badge_text', 'code_label', 'conditions', 'coupon_code', 'cta_text', 'description', 'discount_value', 'expiry_text', 'footer_note', 'offer_text', 'store_name'];
		const [header, ...lines] = couponBatchCsv.trim().split('\n');
		expect(header.split(',').sort()).toEqual(starterVariables);
		expect(lines).toHaveLength(2);
		const code = String((couponBatchExample as unknown as Workflow).nodes.find((node) => node.name === 'Two customers')!.parameters.jsCode);
		for (const name of starterVariables) expect(code.match(new RegExp(`\\b${name}:`, 'g')), name).toHaveLength(2);
		// Every CSV value is the value the workflow renders.
		for (const line of lines) {
			for (const [, value] of line.matchAll(/"([^"]*)"/g)) expect(code, value).toContain(`'${value}'`);
		}
	});

	it('Instagram: renders JPEG, the only format Instagram accepts', () => {
		const render = (socialExample as unknown as Workflow).nodes.find((node) => node.name === 'Render post')!;
		expect(render.parameters).toMatchObject({ delivery: 'link', format: 'jpeg' });
	});
});
