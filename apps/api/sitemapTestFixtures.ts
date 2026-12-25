// what the sitemap's tests and smokes share: every sitemap that the index links to, read as one text
import { toSitemapIndexXml, toSitemapXml } from "./sitemap"

// the xml of every sitemap that the index links to, joined
export async function loadEverySitemapXml(appUrl: string): Promise<string> {
	const sitemapIndexXml = await toSitemapIndexXml(appUrl)
	const sitemapNames = [...sitemapIndexXml.matchAll(/\/sitemaps\/([^<]+)\.xml<\/loc>/g)].map(([, name = ""]) => name)
	const sitemapDocuments = await Promise.all(sitemapNames.map((sitemapName) => toSitemapXml({ appUrl, sitemapName })))
	return sitemapDocuments.join("\n")
}
