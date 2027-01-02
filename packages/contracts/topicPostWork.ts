// the queue of the Topic Post workflows, and the name of the workflow that a Scan starts there.
// this file imports nothing, because the workflow sandbox can't import the Temporal client
export const TOPIC_POST_TASK_QUEUE = "topic-posts"
export const EXPLAINER_TOPIC_POST_WORKFLOW = "publishExplainerTopicPostWorkflow"
