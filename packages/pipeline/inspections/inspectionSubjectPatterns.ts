// The words and the libraries that say which subject a file's code belongs to.
import type { InspectionSubject } from "@carlnotes/contracts/inspections"
import { COMPONENT_PATH_PATTERN } from "./componentFiles"
import { isGoPath } from "./goModules"
import { isCsharpPath, isDotnetPagePath, isPhpPath } from "./inspectionFileRules"
import { isJvmSourcePath, isRustPath } from "./packageManifestPaths"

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
// Match the parts of C# code that a shared word would match by mistake. The namespace System is no `system` call, a
// field's name can start with an underscore, and every Html helper but Raw escapes what it writes.
const csharpNoisePattern = /\bSystem(?:\.Runtime)?(?=[.;])|\b_+(?=[a-z])|\bHtml\.(?!Raw\b)/g
// Name the libraries whose code draws a page or a screen. In Rust, Go, Python, Java, Kotlin, PHP and C# a folder named
// web or client usually holds server code. A template counts by its own ending and an inline page by its text, so no
// template engine is listed. The Rust pattern also names the crates that call the browser and the macros that hold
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

/**
 * Says whether a file's code names an operation of a subject in shared words or in the words of its own language.
 */
export function hasSubjectOperation(
	inspectionSubject: InspectionSubject,
	filePath: string,
	sourceCode: string,
): boolean {
	// Leave out what misleads the shared words in C#.
	if (isCsharpPath(filePath) || isDotnetPagePath(filePath)) {
		const csharpCode = sourceCode.replace(csharpNoisePattern, "")
		return [operationPatternsBySubject, csharpOperationPatternsBySubject].some((patternsBySubject) =>
			patternsBySubject[inspectionSubject]?.test(csharpCode),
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
	if (isRustPath(filePath)) {
		return rustScreenLibraryPattern
	}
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
	// Leave a file of any other language but Go and Python to its path and its operations.
	if (isGoPath(filePath)) {
		return goScreenLibraryPattern
	}
	return /\.py$/i.test(filePath) ? pythonScreenLibraryPattern : undefined
}
