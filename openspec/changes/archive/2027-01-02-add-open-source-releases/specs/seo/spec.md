# Spec Delta

## ADDED Requirements

### Requirement: The explainer Topic Post lets the original rank

The page of a link Topic Post that the app publishes by itself SHALL declare `noindex, follow`, so that search engines
rank the original Topic Post and still follow the link to it. No search engine SHALL be notified about the page.

#### Scenario: A crawler opens the page

- **WHEN** a crawler requests the page of the explainer Topic Post on a public Skill
- **THEN** the server HTML declares `noindex, follow` and links the original Topic Post without nofollow

#### Scenario: A link Topic Post that a person published

- **WHEN** a crawler requests the page of any other published Topic Post of a public shown Topic
- **THEN** its robots declaration is the same as before

## MODIFIED Requirements

### Requirement: The sitemap lists every page worth ranking from live data

`GET /sitemap.xml` SHALL be a sitemap index generated from live queries, never a committed file. It SHALL link one
sitemap of the fixed pages and as many sitemaps of Topics, Podcast Episodes, Topic Posts, teams, and releases as each
kind fills at 5,000 pages a sitemap. The index and each sitemap SHALL be read on their own through the Redis store's
read-through cache with a short time to live, so a request inside it sends no query whatever its query string. A sitemap
that the index does not link SHALL respond 404. The sitemaps SHALL list only pages. These include the static routes
(`/`, `/plans`, `/terms`, `/privacy`, `/trust`, `/specials`, `/specials/day`), the releases index and every published
release's own page, the blog index and every post, every public shown Topic's page at its slugged url, the page of every
published Podcast Episode and Topic Post of a public shown Topic except the link Topic Posts that the app publishes by
itself, and every public team with at least one public Topic, owned or shared with it. A Podcast Episode page's
`lastmod` SHALL be when the Podcast Episode published. A Topic that stops qualifying SHALL leave the sitemap once the
cached copy ends, and its Podcast Episode pages SHALL leave with it. Profile pages SHALL NOT be listed. A profile with a
public Topic keeps its canonical url, every profile keeps its preview tags for anyone who shares a link, and a page of a
username and two counts is too thin to promote to a crawler.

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

#### Scenario: A kind with more than 5,000 pages fills several sitemaps

- **GIVEN** 5,001 published Podcast Episodes of public shown Topics
- **WHEN** a crawler reads the sitemap index
- **THEN** the index links two Podcast Episode sitemaps, and each of the 5,001 pages is in exactly one of them

#### Scenario: A sitemap the index does not link

- **WHEN** a request names a sitemap past the last one of its kind
- **THEN** the response is 404

#### Scenario: The explainer Topic Posts are left out

- **GIVEN** a public Skill with the explainer Topic Post and a Topic Post that its owner wrote
- **WHEN** a crawler reads the sitemaps
- **THEN** they list the owner's Topic Post and not the app's
