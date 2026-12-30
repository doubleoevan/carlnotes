// The words and the libraries that say which subject a file's code belongs to.
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { COMPONENT_PATH_PATTERN } from "./componentFiles"
import { isGoPath } from "./goModules"
import { isCsharpPath, isDotnetPagePath, isPhpPath } from "./inspectionFileRules"
import { isJvmSourcePath, isRustPath } from "./packageManifestPaths"
import { isRubyPath, isRubyTemplate } from "./rubyFilePaths"

// Detect subject operations in inert file text.
const operationPatternsBySubject: Partial<Record<InspectionSubject, RegExp>> = {
	databaseQueries:
		/\b(?:db|database|prisma|sequelize|knex|drizzle|mongoose|redis|typeorm|sql|query|execute|findMany|selectFrom|connection|pool|cursor|session|entityManager|repository|jdbc|objects)\s*(?:[.(`]|->)/i,
	aiCalls:
		/\b(?:generateText|streamText|generateObject|streamObject|embed(?:Many)?|generateContent|invokeModel|invokeAgent|callModel|completeChat|chatCompletion|createMessage|askModel|runModel|generateImage|doGenerate|doStream|completion|acompletion|modelCall|bedrock\.send)\s*(?:<[^<>]*>\s*)?\(|\b(?:messages|completions|embeddings|responses|images)\.(?:create|stream|parse|generate)\s*\((?!\s*\))|\/v\d+\/(?:chat\/completions|messages|responses|embeddings)|\b(?:llm|model|anthropic|openai|genai)\.(?:invoke|generate|chat|stream|call|complete)\s*\(/i,
	capacityAndDeploys:
		/\b(?:Worker|WorkerPool|BullMQ|Queue|FlowProducer|CronJob|taskQueue|concurrency|setInterval|gracefulShutdown|SIGTERM|autoscaling|replicas|scaleToZero|drain|shutdown|preStop|rollout|enqueue|processJob|cron|cronSchedule|scheduleJob|subscribeToQueue|runWorker)\b/i,
	concurrencyAndJobs:
		/\b(?:Worker|Queue|enqueue|schedule|fanout|thread|parallel|asyncio|gather|fork|spawn|goroutine|setInterval|(?-i:forEach)|flatMap|concurrent|TaskGroup|Task\.WhenAll|Promise\.(?:all|allSettled|any|race))\b|\bmap\s*\(\s*async\b|\bgo\s+[\w.]+\(/i,
	frontendRenderingAndBundle:
		/\b(?:React|ReactDOM|document|window|useEffect|createRoot|renderToString|useState|createElement|hydrateRoot|createApp|use client|defineComponent|lazy|import\s*\()\b/i,
	injection:
		/\b(?:sql|query|execute|raw|exec\w*|spawn\w*|subprocess|shell|popen|system|eval|Function|vm|innerHTML|outerHTML|dangerouslySetInnerHTML|insertAdjacentHTML|setHTML|writeFile\w*|readFile\w*|sendFile|open|join|resolve|render_template_string|html|unsafe|mark_safe|Runtime|ProcessBuilder|child_process|Bun\.file)\b|(?:query|execute)Raw|v-html|\{@html/is,
	cryptography:
		/\b(?:crypto\w*|hash(?!code|map|set|table)\w*|digest|md[45]|sha\w*|sign|jwt|jose|bcrypt\w*|passw\w*|random\w*|rand|secrets|token\w*|argon2\w*|scrypt|pbkdf2|cipher\w*|ssl|tls|encrypt\w*|decrypt\w*|keypair|uuid\w*|hmac|openssl|Math\.random)\b/i,
	configuration:
		/\b(?:environment|env|environ|getenv|dotenv|configuration|config|settings|csrf|cors|cookie\w*|setCookie|sameSite|httpOnly|debug|allowOrigins|rejectUnauthorized|tls|https|helmet|trustProxy|verify|listen|securityHeaders)\b|access-control-|content-security-policy/i,
	secrets:
		/\b(?:log|debug|trace|error|warn|captureException|captureMessage|console|print|logger|send|json|headers?|tokens?|password|authorization|secret|credentials?|apiKey|env|process\.env)\b/i,
}
// Detect operations by the names that only Rust gives them. Queries that the source reader lists need no name here.
const rustOperationPatternsBySubject: Partial<Record<InspectionSubject, RegExp>> = {
	databaseQueries: /\b(?:redis|surrealdb|duckdb|libsql|tiberius)::|\b\w*Pool(?:Options|Builder)?::/,
	aiCalls:
		/\b(?:async_openai|anthropic\w*|clust|misanthropic|genai|ollama_rs|openai_api_rs|rig|aws_sdk_bedrockruntime)::/,
	capacityAndDeploys:
		/\b(?:with_graceful_shutdown|graceful_shutdown|shutdown_\w+|ctrl_c|SignalKind|CancellationToken|worker_threads|max_connections)\b/,
	concurrencyAndJobs:
		/\b(?:spawn_\w+|join_all|try_join_all|JoinSet|Futures(?:Unordered|Ordered)|buffered|buffer_unordered|(?:try_)?for_each_concurrent|Semaphore|Mutex|RwLock|mpsc|oneshot|broadcast|(?:into_)?par_\w+|interval(?:_at)?)\b|\b(?:join|try_join|select)!/,
	injection:
		/\b(?:Command::new|fs::\w+|File::\w+|OpenOptions|PreEscaped|RawHtml|libloading|rhai|mlua|pyo3|rquickjs|deno_core)\b/,
	cryptography:
		/\b(?:ring|aes\w*|chacha20\w*|ed25519\w*|x25519\w*|rsa|p256|p384|k256|rustls|native_tls|blake[23]\w*|hkdf)::|\b(?:Aes\w*|ChaCha20\w*|OsRng|thread_rng|danger_accept_\w+)\b/,
	configuration: /\b(?:CorsLayer|AllowOrigin|SetResponseHeaderLayer|danger_accept_\w+)\b/,
	secrets: /\b(?:e?print(?:ln)?|dbg|info|event|span)!|\b(?:tracing|log)::/,
}
// Detect operations by the names that only Java and Kotlin libraries use. An operation that a static check finds needs
// no name here.
const jvmOperationPatternsBySubject: Partial<Record<InspectionSubject, RegExp>> = {
	databaseQueries: /\b(?:EntityManager\w*|\w*(?:Jdbc|Mongo|Entity)Template|SqlSession\w*|\w*Dao)\b/,
	aiCalls:
		/\b(?:AIAgent|AiServices?|\w*Chat(?:Client|LanguageModel|Memory|Model|Options)|\w*(?:Embedding|Image)Model|(?:OpenA[iI]|Anthropic|BedrockRuntime|Ollama)\w*(?:Api|Client))/,
	capacityAndDeploys:
		/\b(?:PreDestroy|DisposableBean|SmartLifecycle|addShutdownHook|awaitTermination|setWaitForTasksToCompleteOnShutdown|\w*ListenerContainerFactory)\b/,
	concurrencyAndJobs:
		/@Async\b|\b(?:\w*Executor\w*|parallelStream|awaitAll|joinAll|runBlocking|coroutineScope|supervisorScope)\b|\b(?:async|launch)\s*[({]/,
	cryptography: /\b(?:hostnameVerifier|Jwt\w*|MessageDigest)\b/,
	configuration: /\b(?:CrossOrigin|\w*[aA]llowedOrigin\w*|setWebContentsDebuggingEnabled)\b/,
}
// Detect operations by the names that only PHP and its libraries use, in any letter case as PHP reads them.
// The static checks and the source reader find the others.
const phpOperationPatternsBySubject: Partial<Record<InspectionSubject, RegExp>> = {
	databaseQueries:
		/\b(?:DB|Redis|Schema)::|\b(?:(?:Document|Entity|Object)Manager\w*|memcached?|mysqli\w*|PDO|pg_\w+|wpdb)\b/i,
	aiCalls:
		/\b(?:Anthropic|Bedrock\w*|Gemini(?:API)?|LLPhant|NeuronAI|OpenAI|Prism)(?:\\|::)|\b(?:Laravel\\Ai|Symfony\\AI|WordPress\\AiClient)\\|\bwp_ai_client_prompt\b/i,
	capacityAndDeploys:
		/\b(?:basic_qos|Horizon|pcntl_\w+|RateLimited\w*|retryUntil|ShouldBeUnique\w*|ThrottlesExceptions\w*|WithoutOverlapping)\b|->(?:onConnection|onOneServer|onQueue)\(/i,
	concurrencyAndJobs:
		/\b(?:Bus|Concurrency|Queue)::|\b(?:curl_multi_\w+|Dispatchable|Fiber|MessageBusInterface|pcntl_fork)\b|(?:->|::)(?:batch|dispatch\w*|pool)\(|\bdispatch(?:_sync)?\(|\bPromise\\/i,
	injection:
		/\b(?:call_user_func\w*|curl_\w+|DOMDocument|file_\w+|fopen|move_uploaded_file|passthru|proc_open|simplexml_\w+|unserialize|wp_remote_\w+)\b|\b(?:Blade|Http|Process|Storage)::/i,
	cryptography:
		/\b(?:crypt|CURLOPT_SSL_VERIFY\w+|lcg_value|mt_rand|openssl_\w+|sodium_\w+|uniqid|verify_peer\w*|withoutVerifying|wp_(?:check_password|create_nonce|generate_password|hash|verify_nonce)\w*)\b/i,
	configuration:
		/\b(?:allow_url_\w+|DISALLOW_\w+|display_errors|error_reporting|ini_set|phpinfo|session_\w+|setrawcookie|trustProxies|validateCsrfTokens|withoutMiddleware|WP_DEBUG\w*)\b|(?<!->|::)\bheader\(/i,
	secrets: /\b(?:dd|dump|error_log|print_r|report|syslog|trigger_error|var_dump|var_export|wp_send_json\w*)\s*\(/i,
}
// Detect operations by the names that only .NET and its libraries use. An operation that a static check finds and a query
// that the source reader lists need no name here. A repository counts where code declares a value of its type.
const csharpOperationPatternsBySubject: Partial<Record<InspectionSubject, RegExp>> = {
	databaseQueries:
		/\b(?:\w*Db(?:Command|Connection|Context)|\w*Sql(?:Command|Connection)|CosmosClient|DbSet|I(?:Async)?(?:Document|Query)Session|IConnectionMultiplexer|IMongo(?:Client|Collection|Database)|IQueryable)\b|\b\w*Repository(?:<[\w.<>, ]{1,200}>)?\??\s{1,9}\w+\s{0,9}[,;)=]/,
	aiCalls:
		/\b(?:Amazon\.BedrockRuntime|Anthropic|Azure\.AI\.(?:Agents|Inference|OpenAI|Projects)|Google\.GenAI|LLama|Microsoft\.(?:Agents\.AI|Extensions\.AI|SemanticKernel)|OllamaSharp|OpenAI)[.;]|\b(?:AIAgent|ChatHistory|IAmazonBedrockRuntime|IChatCompletionService|IEmbeddingGenerator|(?:Add)?(?:Amazon|Azure)?(?:Anthropic|Bedrock|Ollama|OpenAI)\w*(?:ChatCompletion|Client|Service))\b/,
	capacityAndDeploys:
		/\b(?:BackgroundService|ConcurrentMessageLimit|Dis(?:able|allow)ConcurrentExecution|IHost(?:Application)?Lifetime|IHosted(?:Lifecycle)?Service|MaxConcurrent\w+|PrefetchCount|ShutdownTimeout|StopAsync|WorkerCount)\b/,
	concurrencyAndJobs:
		/\b(?:BackgroundService|Channel(?:\.Create\w+|(?:Reader|Writer)?<)|IHosted(?:Lifecycle)?Service|Monitor\.(?:Try)?Enter|Mutex|PeriodicTimer|ReaderWriterLockSlim|SemaphoreSlim|Task\.(?:Factory|Run|WaitAll|WhenAny)|ThreadPool)\b|\block\s*\(/,
	injection:
		/\b(?:Activator\.CreateInstance|Assembly\.Load\w*|DirectorySearcher|HtmlString|IHtmlContent|MarkupString|Process(?:StartInfo|\.Start)|SqlCommand|TagBuilder|XPath\w+)\b/,
	cryptography:
		/\b(?:Aes\w*|DangerousAccept\w+|HMAC\w+|IDataProtect\w+|IPasswordHasher|RC2|Rfc2898DeriveBytes|Rijndael\w*|RSA\w*|SslProtocols|TripleDES\w*|(?:Remote|Server|User)Certificate(?:Custom)?ValidationCallback|TrustServerCertificate)\b|\bDES\w*\.Create\(/,
	configuration:
		/\b(?:AddCors|AllowAnyOrigin|(?:Disable|Ignore)Antiforgery\w*|Enable(?:Cors|DetailedErrors|SensitiveDataLogging)|ForwardedHeaders|IApplicationBuilder|IncludeErrorDetails|RequireHttpsMetadata|SetIsOriginAllowed|Use(?:Cors|DeveloperExceptionPage|DirectoryBrowser|Hsts|HttpsRedirection)|WebApplication|WithOrigins)\b/,
	secrets: /\b(?:ILogger|Log(?:Critical|Debug|Error|Information|Trace|Warning))\b/,
}
// Detect operations by the names that only Ruby and its gems use, in code and in templates. An operation that a static
// check finds and a query that the source reader lists need no name here.
const rubyOperationPatternsBySubject: Partial<Record<InspectionSubject, RegExp>> = {
	databaseQueries:
		/\b(?:ActiveRecord::(?:Base|Migration|Schema)|ConnectionPool|Dalli|Elasticsearch|Mongo|Mysql2|OpenSearch|PG|Redis(?:Client)?|ROM|Searchkick|Sequel|SQLite3)\b|\$redis\b|\.(?:eager_load|includes|preload|with_lock)\b/,
	aiCalls:
		/\b(?:Anthropic|Aws::Bedrock\w*|Boxcars|Cohere|DSPy|Gemini|Google::GenAI|Groq|Langchain|LLM|MistralAI|Ollama|OmniAI|OpenAI|OpenRouter|Raix|RubyLLM)(?:::|\.)|\bacts_as_(?:chat|message|model)\b/,
	capacityAndDeploys:
		/\b(?:ActiveJob|before_fork|discard_on|GoodJob|Karafka|limits_concurrency|on_(?:\w+_)?(?:boot|shutdown)|preload_app|queue_as|retry_on|Shoryuken|Sidekiq|sidekiq_\w+|Sneakers|SolidQueue|worker_(?:shutdown_)?timeout)\b|\btrap[ (]+["':]/,
	concurrencyAndJobs:
		/\b(?:Async|ConditionVariable|deliver_later|Fiber|in_parallel|load_async|Monitor|Mutex|perform_(?:all_later|async|at|bulk|in|later)|Ractor|Typhoeus::Hydra)\b/,
	injection:
		/\b(?:Arel\.sql|class_eval|const_get|constantize|content_tag|Dir|ERB|Faraday|File|FileUtils|find_by_sql|HTTParty|html_safe|HTTPX?|instance_eval|IO|javascript_tag|Kernel|link_to|Liquid|load_file|Marshal|module_eval|Net::HTTP|Nokogiri|Oj|Open3|Pathname|PTY|public_send|RestClient|safe_constantize|sanitize\w*|send_(?:data|file)|simple_format|Tempfile|Typhoeus|unsafe_load|URI|YAML|Zip)\b|%x[^\w\s]|<%==|`[^`\n]*#\{/,
	cryptography:
		/\b(?:authenticate_by|generates_token_for|has_secure_(?:password|token)|JWE|Lockbox|message_verifier|Message(?:Encryptor|Verifier)|RbNaCl|secure_compare|SecureRandom|signed_(?:global_)?id|verify_mode)\b/,
	configuration:
		/\b(?:consider_all_requests_local|content_security_policy|force_ssl|host_authorization|permissions_policy|protect_from_forgery|session_store|skip_(?:before_action|forgery_protection)|verify_mode|VERIFY_NONE)\b/,
	secrets:
		/\b(?:Airbrake|Appsignal|Bugsnag|filter_parameters|Honeybadger|inspect|puts|Rollbar|Sentry|to_json)\b|^[ \t]*pp?[ (]/m,
}
// Match a new row of an association such as chat.messages.create(note_params), which the shared words take for a call
// of an AI model. A call of an AI model has one of these options.
const rubyNoisePattern =
	/\b(?:completions|embeddings|images|messages|responses)\.create\s*\((?!(?:[^()]|\([^()]*\)){0,400}?\b(?:max_tokens|model|parameters):)/g
// Match the parts of C# code that a shared word would match by mistake. The namespace System is no `system` call, a
// field's name can start with an underscore, and every Html helper but Raw escapes what it writes.
const csharpNoisePattern = /\bSystem(?:\.Runtime)?(?=[.;])|\b_+(?=[a-z])|\bHtml\.(?!Raw\b)/g
// Name the libraries whose code draws a page or a screen. In Rust, Go, Python, Java, Kotlin, PHP, C# and Ruby a folder
// named web or client usually holds server code. A template counts by its own ending and an inline page by its text, so
// no template engine is listed. The Rust pattern also names the crates that call the browser and the macros that hold
// markup, in any line but a comment.
const rustScreenLibraryPattern =
	/^(?![ \t]*(?:\/\/|\/?\*)).*\b(?:(?:adw|dioxus|eframe|egui|floem|fltk|freya|gloo|gpui|gtk4?|hypertext|iced|imgui|leptos|makepad_widgets|maud|relm4|slint|sycamore|vizia|wasm_bindgen|web_sys|xilem|yew)(?:_\w+)?::|(?:html|rsx|slint|view)!(?!=))/m
const goScreenLibraryPattern =
	/["`](?:fyne\.io|gioui\.org|github\.com\/(?:a-h\/templ|maragudk\/gomponents|maxence-charriere\/go-app)|maragu\.dev\/gomponents|syscall\/js)["`/]/
const pythonScreenLibraryPattern =
	/^[ \t]*(?:from[ \t]+|import[ \t]+(?:[\w.]+(?:[ \t]+as[ \t]+\w+)?[ \t]*,[ \t]*)*)(?:dash|dominate|fasthtml|flet|gradio|htpy|js|kivy(?:md)?|nicegui|PyQt\d|PySide\d|pyscript|reflex|shiny|streamlit|(?:custom)?tkinter|wx)\b/m
const jvmScreenLibraryPattern =
	/\b(?:android\.(?:app\.Activity|view|webkit|widget)|androidx\.(?:activity|appcompat|compose|fragment|recyclerview|viewpager2?|webkit)|com\.(?:google\.android\.material|vaadin)|kotlinx\.(?:browser|html)|org\.jetbrains\.compose|javafx|javax\.swing)\b/
// a model that implements one of Filament's contracts draws nothing
const phpScreenLibraryPattern =
	/\b(?:Backpack\\CRUD|EasyCorp\\Bundle\\EasyAdminBundle|Filament\\(?!Models\b)\w+|Laravel\\Nova|Livewire|MoonShine|Orchid\\Screen|Sonata\\AdminBundle|Symfony\\UX)\\/
// a project that imports a library for each of its files names none of them. there the call that builds a window tells
const csharpScreenLibraryPattern =
	/\b(?:Avalonia|Eto\.Forms|Microsoft\.(?:AspNetCore\.Components|JSInterop|Maui|UI\.Xaml)|System\.Windows|UnityEngine\.UI(?:Elements)?|Windows\.UI\.Xaml|Xamarin\.Forms)\b|\bInitializeComponent\(\)/

// a component often extends a class of its own project, which has one of these names. an admin panel draws the screens
// that its classes describe
const rubyScreenLibraryPattern =
	/\b(?:ActiveAdmin\.register|Administrate::|Arbre::|Avo::|Cell::ViewModel|Glimmer|Madmin::|Phlex::|RailsAdmin|Trestle\.|ViewComponent::)|<\s*(?:::)?(?:Application(?:Component|View|ViewComponent)|(?:Components|Views)::Base)\b/

/**
 * Says whether a file's code names an operation of a subject in shared words or in the words of its own language.
 */
export function hasSubjectOperation(
	inspectionSubject: InspectionSubject,
	filePath: string,
	sourceCode: string,
): boolean {
	// Leave out what misleads the shared words in C#.
	// Keep possible subjects for Swift calls even where dispatch or an imported implementation hides the work.
	if (
		filePath.endsWith(".swift") &&
		/\b(?:func|init|actor|await|async|subscript|extension)\b|\w+\s*\(/.test(sourceCode)
	) {
		return true
	}
	// Strip C# comments and strings before classifying screen code.
	if (isCsharpPath(filePath) || isDotnetPagePath(filePath)) {
		const csharpCode = sourceCode.replace(csharpNoisePattern, "")
		return [operationPatternsBySubject, csharpOperationPatternsBySubject].some((patternsBySubject) =>
			patternsBySubject[inspectionSubject]?.test(csharpCode),
		)
	}
	// Leave out what misleads the shared words in Ruby.
	if (isRubyPath(filePath) || isRubyTemplate(filePath)) {
		const rubyCode = sourceCode.replace(rubyNoisePattern, "")
		return [operationPatternsBySubject, rubyOperationPatternsBySubject].some((patternsBySubject) =>
			patternsBySubject[inspectionSubject]?.test(rubyCode),
		)
	}
	// Look for the shared words and for the names of the file's own language.
	return (
		(COMPONENT_PATH_PATTERN.test(filePath) &&
			((inspectionSubject === "injection" && /v-html|@html|:innerHTML/.test(sourceCode)) ||
				(inspectionSubject === "frontendRenderingAndBundle" && /v-for|#each|watch\(|onMount/.test(sourceCode)))) ||
		!!operationPatternsBySubject[inspectionSubject]?.test(sourceCode) ||
		// Preserve the language-specific operation checks.
		(isRustPath(filePath) && !!rustOperationPatternsBySubject[inspectionSubject]?.test(sourceCode)) ||
		(isJvmSourcePath(filePath) && !!jvmOperationPatternsBySubject[inspectionSubject]?.test(sourceCode)) ||
		(isPhpPath(filePath) && !!phpOperationPatternsBySubject[inspectionSubject]?.test(sourceCode))
	)
}

/**
 * Finds the screen libraries of a language whose files do not count as frontend code by their folder or their words.
 */
export function findScreenLibraryPattern(filePath: string): RegExp | undefined {
	// Match screen declarations without assigning behavior to framework calls.
	if (filePath.endsWith(".swift")) {
		return /\b(?:SwiftUI|UIKit|AppKit|View|Scene|WindowGroup|ViewController)\b|\bvar\s+body\s*:/
	}
	if (isRustPath(filePath)) {
		return rustScreenLibraryPattern
	}
	// Use the JVM screen imports for Java and Kotlin.
	if (isJvmSourcePath(filePath)) {
		return jvmScreenLibraryPattern
	}
	// Leave out a .phtml template, which counts by its ending.
	if (isPhpPath(filePath) && !/\.phtml$/i.test(filePath)) {
		return phpScreenLibraryPattern
	}
	// Ask for a library in C# source alone. A page of ASP.NET counts by its own ending.
	if (isCsharpPath(filePath)) {
		return csharpScreenLibraryPattern
	}
	// Leave out a page of Arbre, which counts by its ending.
	if (isRubyPath(filePath) && !/\.arb$/i.test(filePath)) {
		return rubyScreenLibraryPattern
	}
	// Leave a file of any other language but Go and Python to its path and its operations.
	if (isGoPath(filePath)) {
		return goScreenLibraryPattern
	}
	return /\.py$/i.test(filePath) ? pythonScreenLibraryPattern : undefined
}
