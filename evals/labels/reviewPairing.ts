import { randomInt, X509Certificate } from "node:crypto"
import { readFileSync } from "node:fs"
import { privatePath } from "../evalPrivate"
import { savePrivate } from "./labelCards"

// pin a short-lived certificate to the private address printed on the Mac
export function localCertificate(address: string): { key: Buffer; cert: Buffer } {
	const key = privatePath("review.key")
	const cert = privatePath("review.pem")
	const result = Bun.spawnSync(
		[
			"openssl",
			"req",
			"-new",
			"-x509",
			"-newkey",
			"rsa:2048",
			"-noenc",
			"-days",
			"2",
			"-subj",
			`/CN=${address}`,
			"-addext",
			`subjectAltName=IP:${address}`,
			"-keyout",
			key,
			"-out",
			cert,
		],
		{ stderr: "ignore" },
	)
	if (!result.success) {
		throw Error("Could not create the local review certificate with OpenSSL 3")
	}
	// show the owner a fingerprint to check on the phone
	const pem = readFileSync(cert)
	console.log("Check this certificate on your phone", new X509Certificate(pem).fingerprint256)
	return { key: readFileSync(key), cert: pem }
}

// keep the one-use code off the network and out of the printed review URL
export function newCode(): string {
	const code = String(randomInt(10000000, 100000000))
	savePrivate("pair.json", { code })
	console.log("From another terminal on this Mac, run bun run eval:labels pair to see your code.")
	return code
}

// restrict data to the first browser paired from the Mac
export function pairPhone(
	handler: (req: Request) => Promise<Response>,
	origin: string,
	path: string,
	code: string,
	onPair: () => void,
): (req: Request, ip: string) => Response | Promise<Response> {
	let remaining = 5
	let device: string | undefined
	const session = crypto.randomUUID()
	const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }
	const reject = (status: number): Response => new Response(null, { status, headers })
	function authorize(req: Request, ip: string): Response {
		// never issue another cookie until the owner restarts the server
		if (device || remaining <= 0 || req.headers.get("origin") !== origin) {
			return reject(403)
		}
		remaining--
		if (req.headers.get("x-review-code") !== code) {
			return reject(403)
		}
		// bind this session only after consuming its one-time code
		onPair()
		device = ip
		return new Response(null, {
			status: 204,
			headers: {
				...headers,
				"Set-Cookie": `__Host-review=${session}; Path=/; HttpOnly; SameSite=Strict; Secure`,
			},
		})
	}
	return (req: Request, ip: string) => {
		// allow only the static page and the one-time form before authentication
		const url = new URL(req.url)

		if (!ip || url.origin !== origin || !url.pathname.startsWith(`${path}/`)) {
			return reject(403)
		}
		// serve only the public shell until pairing succeeds
		const route = url.pathname.slice(path.length)
		if (req.method === "GET" && ["/", "/review.js", "/review.css"].includes(route)) {
			return handler(req)
		}
		if (route === "/pair" && req.method === "POST") {
			return authorize(req, ip)
		}
		// require both the bound device address and its secure cookie after pairing
		if (ip !== device || !req.headers.get("cookie")?.split(/; */).includes(`__Host-review=${session}`)) {
			// reject every unsigned or unpaired request
			return reject(401)
		}
		return handler(req)
	}
}
