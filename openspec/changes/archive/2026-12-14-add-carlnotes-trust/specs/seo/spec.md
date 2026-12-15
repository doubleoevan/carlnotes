# Spec Delta

## MODIFIED Requirements

### Requirement: The sitemap lists every page worth ranking from live data

`GET /sitemap.xml` SHALL be generated from a live query, never a committed file, read through the Redis store's
read-through cache with a short time to live, so a request inside it sends no query whatever its query string. It SHALL
list only pages. These include the static routes (`/`, `/topics`, `/plans`, `/terms`, `/privacy`, `/trust`), the releases index and every
published release's own page, the blog index and every post, every public shown Topic's page at its slugged url, the
page of every published Podcast Episode of a public shown Topic, and every public team with at least one public Topic,
owned or shared with it. A Podcast Episode page's `lastmod` SHALL be when the Podcast Episode published. A Topic that
stops qualifying SHALL leave the sitemap once the cached copy ends, and its Podcast Episode pages SHALL leave with it.
Profile pages SHALL NOT be listed. A profile with a public Topic keeps its canonical url, every profile keeps its
preview tags for anyone who shares a link, and a page of a username and two counts is too thin to promote to a crawler.

Documentation pages SHALL NOT be listed. They are built files in the docs site instead of content this route can read,
and the docs site emits its own sitemap covering them. Both sitemaps are reachable at the origin, and `robots.txt`
continues to point at this one.

#### Scenario: A public topic is listed

- **WHEN** a Topic is public and shown
- **THEN** the sitemap lists its page URL

#### Scenario: A public topic's podcast episode pages are listed

- **WHEN** a public shown Topic has a published Podcast Episode
- **THEN** the sitemap lists the Podcast Episode's page URL with the publish time as its `lastmod`

#### Scenario: A private topic's podcast episodes are not listed

- **WHEN** a private or invite Topic has published Podcast Episodes
- **THEN** the sitemap lists none of them

#### Scenario: The releases index and each release are listed

- **WHEN** the sitemap is fetched
- **THEN** `/releases` appears in it, and so does a `/releases/<tag>` entry for every published, non-prerelease release

#### Scenario: No profile is listed

- **WHEN** the sitemap is fetched
- **THEN** no profile URL appears in it

#### Scenario: No docs page is listed

- **WHEN** the sitemap is fetched
- **THEN** no `/docs` URL appears in it, and the blog index and its posts are still listed

#### Scenario: The docs site publishes its own sitemap

- **WHEN** a crawler looks for the documentation pages
- **THEN** it finds them in the sitemap the docs site emits, with absolute URLs against the production origin

#### Scenario: A repeated request reads the cache

- **WHEN** the sitemap is requested twice inside the cache's time to live, the second time with a new query string
- **THEN** the second request sends no query and returns the same list

#### Scenario: A Topic made private leaves when the copy ends

- **WHEN** an owner makes a listed Topic private
- **THEN** the sitemap built after the cached copy ends lists neither its page nor its Podcast Episode pages

#### Scenario: A crawler discovers Trust

- **WHEN** a crawler reads the site sitemap
- **THEN** it finds one absolute URL for `/trust` alongside `/privacy`
- **AND** the Security FAQ appears in the docs sitemap alone
