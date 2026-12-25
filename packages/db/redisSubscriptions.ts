// the channels that this process listens to, all on one subscriber connection that subscribes them again after a drop
import {
	countError,
	ensureConnected,
	type RedisConnection,
	type RedisConnectionClient,
	scheduleReconnect,
	stopConnection,
	toConnection,
} from "./redisConnection"

// the subscriber connection, built on first use so importing this module never opens a connection
let subscriberConnection: RedisConnection | null = null

// the handler that each channel's messages go to
const handlerByChannel = new Map<string, (channelMessage: string) => void>()

// what runs each time the subscriber connection has come back after a drop, and whether it has connected before
const subscriberReconnectListeners = new Set<() => void>()
let hasSubscriberConnected = false

// the channels that each subscriber client has subscribed, so no channel is subscribed twice on one client
const subscribedChannelsByClient = new WeakMap<RedisConnectionClient, Set<string>>()

/**
 * Delivers a channel's messages to its handler through the process's one subscriber connection.
 * A channel keeps its first handler, and a repeat call changes nothing.
 * An open subscription keeps the process alive.
 */
export function subscribeToChannel(channel: string, onChannelMessage: (channelMessage: string) => void): void {
	// register the channel's first handler, then subscribe the channel
	if (handlerByChannel.has(channel)) {
		return
	}
	handlerByChannel.set(channel, onChannelMessage)
	void subscribeOneChannel(channel)
}

/**
 * Runs a listener each time the subscriber connection has come back after a drop and subscribed every channel again.
 * The first connect runs no listener.
 */
export function addSubscriberReconnectListener(reconnectListener: () => void): void {
	subscriberReconnectListeners.add(reconnectListener)
}

/**
 * Stops the subscriber connection and forgets the channel handlers and the reconnect listeners.
 */
export function forgetRedisSubscriptions(): void {
	// stop the connection, so a reconnect it was waiting on never builds a client
	if (subscriberConnection) {
		stopConnection(subscriberConnection)
	}
	subscriberConnection = null

	// forget what the connection served
	handlerByChannel.clear()
	subscriberReconnectListeners.clear()
	hasSubscriberConnected = false
}

// the subscriber connection, built on first use. each fresh client subscribes every registered channel, then the
// reconnect listeners run if the connection has connected before
function toSubscriberConnection(): RedisConnection {
	subscriberConnection ??= toConnection(async (client) => {
		// subscribe every registered channel
		for (const channel of handlerByChannel.keys()) {
			await subscribeOnClient(client, channel)
		}

		// run the reconnect listeners on every connect after the first
		if (hasSubscriberConnected) {
			runSubscriberReconnectListeners()
		}
		hasSubscriberConnected = true
	})
	return subscriberConnection
}

// run each reconnect listener and log one that throws an error
function runSubscriberReconnectListeners(): void {
	for (const reconnectListener of subscriberReconnectListeners) {
		// run the listener and log an error it throws
		try {
			reconnectListener()
		} catch (error) {
			console.error("redis reconnect listener failed", error)
		}
	}
}

// subscribe one new channel once the subscriber connection is up
async function subscribeOneChannel(channel: string): Promise<void> {
	// return if the subscriber connection cannot connect now. the connection's next successful attempt subscribes the channel
	const connection = toSubscriberConnection()
	if (!(await ensureConnected(connection))) {
		return
	}

	// subscribe the channel unless the connection attempt already subscribed the channel.
	// a failure schedules a reconnect, and the fresh client subscribes every registered channel
	try {
		await subscribeOnClient(connection.client, channel)
	} catch (error) {
		countError("subscribe", error)
		scheduleReconnect(connection)
	}
}

// subscribe a channel on a client at most once. the channel is marked before subscribing, so a concurrent caller skips the channel
async function subscribeOnClient(client: RedisConnectionClient, channel: string): Promise<void> {
	// read or start the client's set of subscribed channels and skip a channel that the set already has
	const subscribedChannels = subscribedChannelsByClient.get(client) ?? new Set<string>()
	subscribedChannelsByClient.set(client, subscribedChannels)
	if (subscribedChannels.has(channel)) {
		return
	}

	// mark the channel, then subscribe the channel
	subscribedChannels.add(channel)
	await client.subscribe(channel, (channelMessage) => deliverChannelMessage(channel, channelMessage))
}

// run a channel's handler with a channel message and log an error that the handler throws
function deliverChannelMessage(channel: string, channelMessage: string): void {
	try {
		handlerByChannel.get(channel)?.(channelMessage)
	} catch (error) {
		console.error(`redis handler for ${channel} failed`, error)
	}
}
