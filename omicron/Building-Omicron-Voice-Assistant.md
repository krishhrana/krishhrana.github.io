# Building Omicron Voice Assistant

[Try Omicron on TestFlight](https://testflight.apple.com/join/PDDVPbPr)

[Watch the system walkthrough (2:48)](visuals/Omicron-walkthrough.mp4)

Humans are very good at naturally having conversations. We can effortlessly know when to interrupt and handoff the floor in a conversation and naturally adapt to new information. Much of this happens subconsciously during a conversation.

Replicating this in a voice assistant represent considerable engineering challenges. For a general purpose voice assistant to be useful, it has to understand speech, tone, intent and reliably execute the tasks requested by the user. This has to be done while performing realtime conversation, accommodating for interruptions, and with zero perceived latency for the users.

This rhythm breaks with current generation of voice assistants that depend on turn detectors or have a cascading architecture of speech-to-text -> LLM -> text-to-speech. In cascading architecture, the LLM is mainly used as the brain with dual responsibility of understanding user’s intentions as well as carrying out the tasks requested. Furthermore, in converting speech to text we discard important acoustic information like intonations, emphasis and tones.

Additional challenge arises in determining when the user has finished speaking. Conventional turn detection models add latency to the conversation and feel unnatural. If the turn detectors are applied aggressively, the user can be cutoff mid thought, while if they are too passive, the conversation can feel sluggish.

In addition to this, the cascading architecture introduces a fundamental tradeoff in latency vs intelligence. Here the single LLM is responsible for both maintaining user conversation as well as performing complex tasks. They work under different latency constraints. Complex tasks require the LLM to perform multiple rounds of reasons, call external tools and combine information from multiple sources. Using intelligent models improves the reasoning and the quality of the task performed but it comes at the cost of responsiveness for continuous conversations.

We think of voice models as an interface to underlying raw models. This framing helps us in decoupling different responsibilities for a personal assistant. The interface can itself adapt and be personal to the user. Where needed it can delegate important or complex tasks to a remote server (in this case an LLM) keeping the UI responsive while heavy computation is performed server-side.

Using voice instead of chat as an interface requires us to accommodate for natural human behavior while speaking.

We define the properties of a helpful voice assistant as follows:

- **Responsiveness:** It should support full-duplex conversations with realtime and zero perceived latency. It should be responsive even while performing complex tasks.
- **Interruptibility and Steerability:** The user should be able to interrupt the assistant mid-conversation, redefine or change objectives mid-execution.
- **Concurrent Task Execution:** The assistant should be able to execute multiple complex tasks concurrently while maintaining responsiveness and continuous conversation with the user.
- **Contextual Awareness:** The assistant should understand user’s tone, intentions, and requests, adapt to user’s preference and retain relevant context across conversation and develop an understand of user’s preferences.

## 01. Designing the System

Our primary objective in design Omicron was the keep the voice model responsive even while the assistant was executing a complex user request. Additionally, the user should be able to interrupt, or modify the task mid-execution or initiate another task while waiting on the first one to complete. This drives our architectural and design decisions for Omicron.

### 1.1 Functional Requirements and Architectural Constraints

Consider the following conversation:

![The user starts a flight search, adds a nonstop constraint and asks for a hotel confirmation. The hotel lookup finishes first while the flight search continues.](visuals/01-conversation.png)

*Figure 1. The hotel lookup finishes while the first worker is still checking fares. Timing is illustrative.* [See the searches overlap (0:16)](visuals/01-conversation.mp4)

Here the user is asking the assistant to find the cheapest flight from San Francisco to New York this Friday. To perform this task, the assistant may have to query multiple websites, compare fares and account for the user’s preferences. This can take several seconds to even minutes depending on the external services, the number of reasoning steps involved and complexity of the task itself. By the time it retrieves the fares, the user may have already changed the search criteria.

This places a constraint on how task executions are handled. If the voice model processes every user requests sequentially, it is blocked while it waits for the browser to return the fare and produce the final answer. If the user says “Actually, nonstop only” during this time, the model cannot act on the correction until the original task finishes. This disrupts the natural flow of conversation and prevents the user from steering the task during execution.

In Omicron, the voice model delegates the task to a background agent that executes it asynchronously. This allows the voice model to continue listening and responding to the user while the task is in progress.

Additional consideration is how user interruptions are handled. When the user interrupts, we want the assistant to stop speaking immediately. However, every user interruption does not necessary imply interrupting the ongoing task. Depending on what the user says next, we may either have to start a new task, or modify an ongoing one. In our example, “Nonstop only” modifies the existing flight search, where as finding the hotel confirmation is an independent task that can be executed concurrently.

### 1.2 Separating Conversation from Task Execution

Omicron is organized into two layers with distinct responsibilities and latency requirements.

![The phone exchanges audio with OpenAI Live over WebRTC. Control messages cross the gateway on two WebSocket connections. A sideband WebSocket connects the runtime to the same Live session.](visuals/02-architecture.png)

*Figure 2. Audio, control messages and sideband events take separate paths through a call.* [Trace the hotel lookup (0:28)](visuals/02-architecture.mp4)

The conversation layer handles the continuous audio loop between the user and the voice model. The iOS client connects directly to OpenAI Live model over WebRTC, enabling bidirectional audio streaming, natural turn-taking, and interruptions. The model maintains conversational context and determines when a request requires delegation.

The execution layer handles background agents and their orchestration. It runs inside a per-user Daytona sandbox and is responsible for routing requests, managing agent lifecycles, executing tools, and persisting results. Multiple agents can execute independently while the conversation continues.

The two layers communicate asynchronously through a sideband WebSocket attached to the same Live session. The conversation layer emits delegation events, and the execution layer returns completed results that the voice model can incorporate into the ongoing dialogue. A separate control WebSocket through the gateway handles session negotiation, connection lifecycle, and client-facing task updates.

This separation keeps long-running operations off the conversational critical path and gives background agents an execution lifecycle independent of the voice connection.

## 02. Establishing a Real-Time Voice Session

### 2.1 Transport and Session Establishment

The conversation and execution layers describe the logical separation of responsibilities in Omicron. At the infrastructure level, these responsibilities are distributed across three components. The client (iOS) manages audio capture, playback, and the user interface. The gateway (Cloudflare) handles authentication, sandbox provisioning, connection routing, and access to persistent storage. The runtime (Daytona) provides an isolated execution environment for each user, managing the Live session, conversation history, background agents, and tool execution.

When a user initiates a voice session, the client opens an authenticated WebSocket connection to the gateway. The gateway ensures the user’s runtime is running and forwards the client’s WebRTC offer to it. The runtime creates an OpenAI Live session, attaches a sideband WebSocket, and returns the WebRTC answer through the gateway. The client then establishes a direct, bidirectional audio connection with OpenAI. Once connected, audio travels directly between the phone and Live. The gateway relays text control frames.

![iOS sends an SDP offer through the gateway to the runtime. The runtime creates a Live session, receives the answer and session ID, attaches a sideband by ID and returns the answer. Audio then flows between iOS and Live.](visuals/03-session.png)

*Figure 3. The runtime opens its sideband by session ID before forwarding the SDP answer to iOS.* [Follow the handshake (0:21)](visuals/03-session.mp4)

Consider a user asking, “Find my flight confirmation in Gmail and tell me when I land.” The voice model interprets the request and emits a delegation event over the sideband connection. The runtime captures the relevant conversation context and routes the request to a background agent. While the agent searches Gmail, the user can continue speaking, refine the request, or initiate another task. Once the agent completes its task, the runtime persists the result through the gateway and sends it to the active Live session as commentary. The voice model incorporates the result into a spoken response, which streams directly back to the client over WebRTC. Throughout this process, the gateway relays task progress and tool activity to the client over the existing control WebSocket.

## 03. Asynchronous Agent Orchestration

### 3.1 Delegation Protocol and Context Reconstruction

When the voice model decides to delegate a request, it emits a `session.delegation.created` event containing a unique delegation ID and an `offset_ms` value representing the point in the session’s audio timeline at which delegation occurred. The runtime uses this offset to reconstruct the request from the transcript fragments received so far. A fragment is eligible for inclusion if its end timestamp satisfies `end_ms <= offset_ms`. Fragments that extend beyond the cutoff are excluded in their entirety, even if they began before it. This allows Omicron to establish a precise boundary between requests within a continuous stream of speech.

Before queuing the delegation, the runtime creates an immutable snapshot containing the latest eligible user message as the instruction and up to ten preceding messages as conversational context, preserving their chronological order and speaker roles.

![At a cutoff of 4,500 milliseconds two complete fragments form “Actually, nonstop only.” The fragment “And find” has started but does not end until 4,930 milliseconds.](visuals/04-cutoff.png)

*Figure 4. At 4,500 ms the third fragment is incomplete. We passed this synthetic transcript through Omicron’s history code.* [Compare the cutoffs (0:20)](visuals/04-cutoff.mp4)

### 3.2 Task Scheduling and Concurrent Execution

Once a delegation has been captured and its context reconstructed, the runtime needs to determine how to schedule it. We separate task admission from task execution. Admission determines which worker should handle a request and how it should be incorporated into that worker’s existing state. Execution is the responsibility of the individual worker.

#### Ordered Task Admission

Incoming delegations are placed into a FIFO `asyncio.Queue` maintained by the runtime. The sideband event handler captures the delegation and returns immediately, allowing it to continue processing incoming transcript fragments and provider events.

A dedicated asynchronous consumer processes delegations in the order they were received. It waits for each delegation to be admitted or rejected before processing the next one, without waiting for the underlying task to complete.

This ordering is particularly important when users issue instructions in quick succession. If a user requests a flight search and immediately corrects the departure date, the first request needs to be registered before the scheduler evaluates the correction. Otherwise, the correction could be interpreted as an independent task.

Each delegation is identified by a unique `delegation_id`. Before making a task executable, the runtime persists its admission through the gateway. This provides a durable record of accepted work and allows duplicate submissions to be detected.

#### Concurrent Worker Execution

Each worker is implemented as an independent, long-lived `asyncio.Task` running on the runtime’s event loop. It maintains its own task queue, execution state, OpenAI Conversation, and agent resources.

A worker executes one logical run at a time, while multiple workers can execute concurrently. When the flight worker is awaiting a browser interaction or model response, the event loop can advance the Gmail worker, process incoming delegations, or deliver results to the voice session. Each worker also maintains a separate conversation history. This isolates intermediate reasoning, tool calls, and execution results while preserving the context necessary for subsequent follow-up requests.

Omicron currently supports up to 32 workers per user runtime. When capacity is reached, the scheduler can reclaim an idle worker with no pending tasks. If every worker is occupied, new worker creation is rejected to protect ongoing execution.

### 3.3 Semantic Routing

Determining whether two requests belong to the same task is fundamentally a semantic problem. Omicron uses a dedicated routing agent to make this decision.

For every incoming delegation, the runtime constructs an immutable snapshot of the available workers. Each snapshot contains the worker’s identifier, execution state, current task, queued instructions, corrections already delivered to the active run, and a summary of its most recently completed work.

The router receives these snapshots alongside the reconstructed delegation context and produces a structured routing decision containing an action and a `worker_id`. A `new` decision creates a worker for an independent objective. A `steer` decision directs a correction to a currently executing run. A `follow_up` decision schedules a new run within an existing worker’s retained conversation.

For example, a request to search for flights creates a new worker. Changing the departure date steers the active flight search, while asking the agent to compare the two cheapest options after the search completes constitutes a follow-up. An unrelated request to retrieve a hotel confirmation from Gmail creates another worker.

![D1 starts flight run A1. D2 steers A1. D3 starts hotel run B1, which overlaps A1. D4 starts A2 on the original flight worker after A1 finishes.](visuals/05-admission.png)

*Figure 5. D1 and D2 share a run. D4 reuses the worker but starts a new run.*

The runtime validates each routing decision against the worker registry before admitting it. If no eligible workers exist, it bypasses the routing model entirely and creates a new worker directly.

### 3.4 Steering an Active Worker

Handling corrections introduces an additional concurrency problem. A user can change an instruction while a worker is generating a response, executing a tool, or waiting for an external service.

To handle this, we represent each delegation to the worker as a single run. Each run has its own identifier, allowing corrections to target a specific active run within the worker.

When a correction is admitted, the worker requests an after-turn cancellation through the OpenAI Agents SDK using `cancel(mode="after_turn")`. This allows the current turn, including any tool calls already in progress, to finish. The worker then drains the execution stream, captures its resumable `RunState`, appends the correction using `add_input()`, and resumes execution from the checkpoint within the same conversation.

Multiple corrections arriving before the checkpoint is reached can be incorporated in order during a single resumption. Previously completed tool calls remain part of the execution history, avoiding the need to restart the task from scratch.

There is also a race condition between routing and execution. A worker may complete its run while the router is still evaluating a correction. The scheduler revalidates the target `run_id` before admission and converts a stale steering decision into a follow-up if the original run has already finished. The worker applies the same fallback if completion occurs before the correction can be incorporated.

![A correction can reach A1 before it finishes, in which case the worker resumes A1 with new input. If A1 finishes first, the worker schedules A2 with the same conversation.](visuals/06-steering.png)

*Figure 6. Two possible outcomes for D2, depending on when A1 finishes.* [Compare the two outcomes (0:21)](visuals/06-steering.mp4)

## 04. Compute Allocation and User Isolation

As we introduced concurrent background workers, another architectural question emerged. Where should these agents execute, and what should constitute the unit of compute allocation?

An agent executing tasks on behalf of a user is inherently stateful. It interacts with authenticated browser sessions, accesses connected accounts, maintains local files, and communicates with external services such as WhatsApp. Much of this state exists outside the application database, making user isolation a concern that extends beyond conventional database-level access controls.

Consider two users asking Omicron to retrieve their respective flight reservations from the same airline website. Both agents could execute identical browser automation instructions, yet the account they access depends entirely on the browser’s authenticated session, cookies, and local storage.

### 4.1 Choosing the Isolation Boundary

A shared pool of workers would allow us to distribute tasks across available compute resources and achieve higher resource utilization. However, this approach would require us to explicitly manage user isolation across every stateful component, including browser contexts, filesystem operations, authentication sessions, and connector processes. An error in any of these mechanisms could expose one user’s state to another.

At the other extreme, provisioning an isolated environment for every task would introduce significant startup overhead, duplicate resources, and complicate state sharing between agents working on related objectives.

We chose to allocate one isolated Daytona sandbox per user. All background workers belonging to a user execute within the same sandbox, sharing access to their authenticated environment while maintaining independent agent conversations and execution state.

This gives us two distinct levels of isolation. Infrastructure-level isolation separates users, while application-level context isolation separates concurrent agents belonging to the same user.

![Each user maps to a separate Daytona sandbox. Within one sandbox, workers keep separate agent conversations and use the same user’s browser profile, files and connectors.](visuals/07-isolation.png)

*Figure 7. Each worker retains its own conversation. Workers in the same sandbox share the user’s browser state.*

### 4.2 Dynamic Compute Allocation

During onboarding, the gateway provisions a sandbox from a versioned runtime snapshot containing the agent server, Chromium, Playwright MCP server, WhatsApp bridge, and supporting services. Each sandbox is configured with 2 vCPUs, 2 GB of memory, and 5 GB of disk space.

The gateway maintains a persistent mapping between the authenticated `user_id` and its corresponding sandbox in PostgreSQL. A unique constraint on `user_id`, combined with time-bound database leases, coordinates concurrent provisioning and lifecycle operations.

Each runtime receives a dedicated, rotating credential that establishes its identity when communicating with the gateway. When an agent requests access to a connected service, the gateway resolves the owning user from the authenticated runtime identity before granting access.

Subsequent voice sessions reuse the existing sandbox. If the sandbox has stopped, the gateway starts it and verifies runtime readiness before establishing the voice connection.

### 4.3 Resource Utilization and Tradeoffs

The primary disadvantage of allocating compute per user is resource utilization. A shared execution pool can redistribute unused capacity across users, whereas a dedicated sandbox incurs overhead even when its agents are idle. Maintaining a Chromium instance and supporting connector processes further increases the baseline resource footprint.

To reduce idle compute consumption, we configure sandboxes to automatically stop after 30 minutes of inactivity. This introduces a cold-start penalty when a user returns to an inactive environment. We mitigate part of this latency by allowing voice initialization to proceed once state restoration is verified, while Chromium and background worker dependencies continue initializing.

Compute is also shared among workers within a sandbox. Although the runtime supports up to 32 concurrent workers, they operate within the same CPU and memory budget. This works particularly well for I/O-bound agent workloads, where much of the execution time is spent awaiting model inference, network requests, and external tool responses. Resource-intensive browser operations, however, can introduce contention between workers.

Ultimately, we chose to accept lower compute utilization and additional lifecycle management complexity in exchange for a stronger user isolation boundary, persistent authenticated environments, and a simpler model for managing state across concurrent agents.

## 05. Tool Calling

Consider a slightly more involved request.

*“Check my WhatsApp messages since yesterday for the final dates of our Boston trip, compare them with my hotel reservation, and let the group know if there’s a mismatch.”*

A single background worker can execute this entire request, carrying information across integrations within the same reasoning loop. The OpenAI Agents SDK manages tool invocation and result propagation, while the underlying integrations run inside the user’s sandbox.

We extended the existing WhatsApp and Playwright MCP servers to address several limitations that surfaced when exposing these capabilities to autonomous agents.

### 5.1 Discovering Relevant Conversations

The first challenge is identifying where the relevant information lives. The original itinerary might have been shared in a group chat, while a subsequent correction came through a direct message. Searching by contact or group name assumes the worker already knows where to look.

We introduced `whatsapp_list_recent_chats`, a temporal discovery tool that queries the locally synchronized SQLite database for conversations active within a given time window. The worker can enumerate active conversations, retrieve their messages, and reconstruct the sequence of events across chats.

An interesting problem arises when paginating over conversations ordered by their latest activity. A conversation on the second page could receive a new message, move ahead of the current cursor, and disappear from the remainder of the traversal.

We capture the maximum message row ID at the beginning of each traversal and propagate it through subsequent pagination cursors. Within this boundary, the latest message timestamp, conversation type, and identifier form a composite ordering key. This gives the worker a stable view of recent activity while the underlying database continues to receive messages.

![The first page contains Office and Family. A new Boston message moves that chat above the cursor. Without the row limit page two returns only Running. With row IDs at most 42 it returns Boston and Running.](visuals/08-pagination.png)

*Figure 8. In this four-chat SQLite test, filtering out row 43 keeps Boston on page two.* [Watch Boston change position (0:19)](visuals/08-pagination.mp4)

### 5.2 Authenticated Browser Automation

Once the worker establishes the updated travel dates, it needs to access the user’s reservation. While Playwright MCP already provides the primitives for navigating and interacting with websites, authenticated workflows introduce a separate concern around credential handling.

We extended Playwright MCP with two native tools, `browser_list_login_accounts` and `browser_login`.

The worker discovers available accounts and identifies the login fields through Playwright’s accessibility snapshot. It passes the account identifier and element references to `browser_login`. The Playwright process retrieves the requested credentials directly from the gateway following runtime authentication and account-level permission checks, then populates the corresponding fields.

This keeps credential values out of the tool arguments and responses while preserving the worker’s flexibility to navigate multi-step authentication flows, handle dynamic forms, and verify successful login.

![The worker supplies an account ID and field references. Playwright obtains authorized credentials from the gateway, fills the browser form and returns field names and status to the agent.](visuals/09-login.png)

*Figure 9. Playwright receives the credentials. The tool returns the status and field names to the model.*

We also modified the Playwright extension to close the tabs associated with each MCP connection upon disconnect. This allows concurrent workers to reuse the user’s authenticated browser profile without accumulating tabs across executions.

### 5.3 Handling Side Effects and Execution Failures

Having established that the reservation conflicts with the updated itinerary, the worker can now send a message to the group. This is where the semantics of failure change.

A failed message retrieval can generally be retried. A failed message send is ambiguous. WhatsApp may have accepted the message before the MCP connection terminated, leaving the worker without an acknowledgement.

We decoupled the lifecycle of MCP connections from the worker’s conversation. Connections are scoped to individual runs, while the conversation persists across subsequent executions. If a connection fails, the runtime can reconstruct the worker’s resources on the next run without automatically replaying the original request.

This distinction allows us to recover from transport failures while preserving execution context and avoiding blind retries of operations with external side effects.

## 06. Execution Guarantees and Failure Recovery

### 6.1 Execution Ownership and Leases

A background agent can continue executing long after the user disconnects from a voice session. This introduces a challenge for the gateway. If the runtime crashes midway through execution, there is no longer a process responsible for reporting the task’s completion or failure. Without a recovery mechanism, the task could remain in the `running` state indefinitely.

We address this using a lease-based ownership model. A lease grants a runtime process exclusive permission to execute background tasks for a given user runtime for a limited period of time.

During initialization, the runtime generates a unique `instance_id` and acquires a 60-second lease from the gateway, which records the ownership and expiration timestamp in PostgreSQL. The runtime sends a heartbeat every 15 seconds, extending the lease by another 60 seconds from each successful renewal. A task can therefore execute for several minutes as long as the runtime continues renewing its lease.

The distinction becomes important during network partitions. A runtime may lose connectivity to the gateway while its workers continue interacting with external services. If another process were allowed to immediately take over execution, both processes could independently perform actions on behalf of the same user.

To prevent this, the gateway rejects competing ownership requests while a lease is active. The runtime independently tracks its lease expiration using a monotonic clock and shuts down its workers if it cannot confirm renewal before the deadline.

Once the lease expires, the gateway reconciles outstanding tasks when a new process acquires ownership or the user retrieves their task history. Unfinished tasks are marked as `interrupted`, preserving their original execution context without automatically replaying potentially irreversible actions.

![A 60-second lease starts at zero and renews at 15 and 30 seconds. At 60 seconds the gateway rejects B. With no further confirmations A stops its workers at 90 seconds. B can acquire ownership after expiry.](visuals/10-lease.png)

*Figure 10. The last confirmed renewal determines when A must stop. The timeline ignores network transit time.* [Follow the lease (0:21)](visuals/10-lease.mp4)

### 6.2 Durable Result Persistence

A different failure scenario arises when a worker successfully completes its task but the gateway is temporarily unavailable. At this point, the execution outcome is known, and repeating the computation would be unnecessary.

We implemented a persistent outbox within the runtime. Upon completion, the worker journals its result, including the original request, subsequent corrections, execution metadata, and full output, to the sandbox’s local filesystem.

The journal is written to a temporary file, flushed using `fsync`, and atomically linked into the outbox directory. We also flush the parent directory to persist the directory entry. These operations execute on a separate thread to prevent filesystem latency from blocking the event loop shared with the voice session.

An asynchronous writer forwards pending results to the gateway and retries unsuccessful writes. On process restart, the runtime scans the existing outbox and resumes delivery of pending results.

### 6.3 Idempotency and Concurrent Recovery

The outbox introduces the possibility of duplicate submissions. A gateway may successfully commit a result to PostgreSQL but fail to acknowledge the write before the connection terminates.

To make these retries safe, each execution result carries a stable `result_id`. The gateway uses this identifier to deduplicate submissions and atomically persist the result alongside the corresponding task state.

We also enforce a single terminal outcome per delegation. If a delayed result arrives after the gateway has already reconciled an interrupted task, the previously committed outcome is preserved. This allows result delivery and failure recovery to operate independently without producing conflicting execution records.

### 6.4 Decoupling Result Persistence from Voice Delivery

Persisting a result and communicating it to the user have different delivery requirements.

When a worker completes its execution, the runtime captures the currently connected voice session’s identifier. Once the gateway confirms persistence, the runtime delivers the result over the sideband connection, provided the same voice session is still active.

We track delivery attempts independently for each result within a session. If an acknowledgement is lost after submitting a result to the voice model, we avoid automatically resubmitting it, since the model may have already started communicating the result to the user.

This gives us idempotent retries for result persistence and at-most-once announcement attempts within a voice session. The complete execution outcome remains accessible through the application regardless of whether it was communicated verbally.

![The gateway commits result A1 but its acknowledgement is lost. Retrying with the same ID leaves one saved result. Only the same active voice session is eligible for a delivery attempt.](visuals/11-outbox.png)

*Figure 11. If the call ends before confirmation, A1 stays in history and the runtime skips voice delivery.* [Follow the retry (0:22)](visuals/11-outbox.mp4)

## 07. Conclusion

We built Omicron to preserve the order of a conversation without forcing tasks to finish in that order. When the user says “Nonstop only,” the runtime needs to know which flight search to update. The hotel confirmation can still come back first, and the voice model can share it while the flight worker is comparing fares. If the user hangs up at that point, the worker can finish the search and save the result for later.
