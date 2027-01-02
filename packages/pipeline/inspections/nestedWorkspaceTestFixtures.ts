// an app with the folders of qoomon/actions--access-token at commit e44efba1. the server declares the packages that the
// deployments import
export const AWS_FOLDER = "server/deployments/aws"
export const CLOUDFLARE_FOLDER = "server/deployments/cloudflare"

/**
 * Returns the files of the server and of its deployments, which share one lockfile. The infrastructure folder is an npm
 * project with its own lockfile.
 */
export function toServerDeploymentFiles(): Map<string, string> {
	return new Map([
		[
			"server/package.json",
			JSON.stringify({
				name: "server",
				engines: { node: "24.x" },
				workspaces: ["deployments/cloudflare", "deployments/aws", "deployments/vercel", "deployments/netlify"],
				dependencies: { "@hono/aws-lambda": "^1.0.3", "@hono/netlify": "^1.0.2", hono: "^5.0.5" },
				devDependencies: { "unused-helper": "^2.0.0" },
			}),
		],
		[
			"server/package-lock.json",
			JSON.stringify({
				lockfileVersion: 3,
				packages: {
					"deployments/aws": { version: "0.0.0" },
					"deployments/cloudflare": { version: "0.0.0" },
					"node_modules/hono": { version: "5.0.5" },
					"node_modules/@hono/aws-lambda": { version: "1.0.3" },
					"node_modules/@hono/netlify": { version: "1.0.2" },
					"node_modules/@aws-sdk/client-secrets-manager": { version: "3.1197.0" },
					"node_modules/unused-helper": { version: "2.1.0" },
				},
			}),
		],
		["server/app.ts", 'import { Hono } from "hono"\nexport const app = new Hono()\n'],
		[
			`${AWS_FOLDER}/package.json`,
			JSON.stringify({ dependencies: { server: "file:../../", "@aws-sdk/client-secrets-manager": "^3.1197.0" } }),
		],
		[
			`${AWS_FOLDER}/index.ts`,
			[
				'import { SecretsManagerClient } from "@aws-sdk/client-secrets-manager"',
				'import { handle } from "@hono/aws-lambda"\nimport type { Context } from "hono"\nimport { app } from "../../app"',
				"const secrets = new SecretsManagerClient({})",
				"export const readSecrets = (context: Context) => [context, secrets]",
				"export const handler = handle(app)",
			].join("\n"),
		],
		[`${CLOUDFLARE_FOLDER}/package.json`, JSON.stringify({ dependencies: { server: "file:../../" } })],
		[`${CLOUDFLARE_FOLDER}/index.ts`, 'import { Hono } from "hono"\nexport default new Hono()\n'],
		[
			"server/deployments/netlify/functions/index.ts",
			'import { handle } from "@hono/netlify"\nimport { app } from "../../../app"\nexport default handle(app)\n',
		],
		[`${AWS_FOLDER}/infrastructure/package.json`, JSON.stringify({ dependencies: { "aws-cdk-lib": "^2.1.0" } })],
		[`${AWS_FOLDER}/infrastructure/package-lock.json`, JSON.stringify({ lockfileVersion: 3, packages: {} })],
		[`${AWS_FOLDER}/infrastructure/stack.ts`, 'import { Hono } from "hono"\nnew Hono()\n'],
	])
}
