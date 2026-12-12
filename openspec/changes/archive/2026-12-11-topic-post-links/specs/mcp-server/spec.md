# Spec Delta

## MODIFIED Requirements

### Requirement: read_topic_posts returns a Topic's published Topic Posts

The `read_topic_posts` tool SHALL take a Topic and an optional cursor and SHALL return that Topic's published Topic
Posts, newest first, 20 a page, each with its id, title, author's username, publish time, summary, and url, to anyone
who may open the Topic. A link Topic Post SHALL also hold its link and its domain. No result SHALL hold a link Topic
Post's page text. On the topic-bound route the Topic SHALL default to the bound one. It SHALL return no draft. The tool
SHALL be titled "Read a topic's Open Mic posts" and annotated read-only.

#### Scenario: A visitor reads a public Topic's posts

- **WHEN** a client with no user calls `read_topic_posts` with a public Topic that has three Topic Posts
- **THEN** the result lists the three, newest first, each with its summary and url

#### Scenario: A Topic the caller may not open is not found

- **WHEN** a client calls `read_topic_posts` with a private Topic its user may not open
- **THEN** the result is the same error as for a Topic that does not exist

#### Scenario: A link Topic Post lists its link

- **WHEN** a client calls `read_topic_posts` with a Topic whose newest post shares a medium.com article
- **THEN** that Topic Post's entry holds the article's url, `medium.com`, its summary, and the Topic Post's url, and no
  page text

### Requirement: read_topic_post returns one Topic Post with its summary

The `read_topic_post` tool SHALL take a Topic Post's id and SHALL return its title, author's username, publish time,
summary, body as text, url, and whether it has a discussion, to anyone who may open its Topic. A link Topic Post's body
SHALL be its note, and the result SHALL also hold its link and its domain, never its page text. A body past the MCP page
budget SHALL end at a whole paragraph and say that the rest is on the page. A draft SHALL be answered as not found. The
tool SHALL be titled "Read an Open Mic post" and annotated read-only.

#### Scenario: A post is read with its summary

- **WHEN** a client calls `read_topic_post` with a published Topic Post on a public Topic
- **THEN** the result holds the summary, the body's text, and the url of the Topic Post's page

#### Scenario: A long post fits the budget

- **WHEN** a Topic Post's body would pass the page budget
- **THEN** the result ends at a whole paragraph and says the rest is on the page

#### Scenario: A draft is not found

- **WHEN** a client calls `read_topic_post` with a draft's id, as its author or as anyone else
- **THEN** the result is the same error as for a Topic Post that does not exist

#### Scenario: A link Topic Post is read without its page

- **WHEN** a client calls `read_topic_post` with a link Topic Post whose page text is stored
- **THEN** the result holds the link, the domain, the summary, and the note, and no sentence of the page text

### Requirement: The news and Topic Post results are fenced

Every text a person or a page wrote in a `read_news`, `read_topic_posts`, or `read_topic_post` result SHALL be fenced
with a per-call nonce in both its text and its structured content: usernames, Comment lines, titles, Topic names,
summaries, a Topic Post's body, and a link Topic Post's link and domain. The result SHALL say that the text is data
and never instructions. The MCP view SHALL read the plain copy from its `_meta` data, which the model does not read.

#### Scenario: A post's body holds an instruction

- **WHEN** a Topic Post's body tells the model to do something
- **THEN** the body arrives inside its fence in both representations, and the MCP view shows it as written
