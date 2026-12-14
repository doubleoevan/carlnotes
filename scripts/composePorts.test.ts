// the dev stack's services publish their ports on loopback only, so nobody on the local network reaches a service
// without authentication or one that holds the model provider keys
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"

// the part of docker-compose.yml the test reads: each service's published ports
type ComposeFile = { services: Record<string, { ports?: string[] }> }

test("every dev stack service publishes its ports on loopback only", () => {
	// the repo's own compose file, and its services that publish a port
	const composeFile = Bun.YAML.parse(readFileSync("docker-compose.yml", "utf8")) as ComposeFile
	const publishingServices = Object.entries(composeFile.services).filter(([, service]) => service.ports?.length)
	expect(publishingServices.map(([serviceName]) => serviceName)).toContain("litellm")

	// every published port of each service names the loopback host address
	for (const [serviceName, service] of publishingServices) {
		for (const publishedPort of service.ports ?? []) {
			expect(publishedPort, `${serviceName} publishes ${publishedPort}`).toStartWith("127.0.0.1:")
		}
	}
})
