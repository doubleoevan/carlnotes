//! Checks the calls that a request waits for, the work that starts at once and the calls to AI models.

use crate::projects::{list_page_checks, read_beside_models};
use crate::support::{list_checks, read_files};

#[test]
fn finds_a_call_that_a_request_waits_for() {
    let page_text = r"<?php
use GuzzleHttp\Client;
use GuzzleHttp\ClientInterface;
use Illuminate\Support\Facades\Http;
use Psr\Http\Client\ClientInterface as PsrClient;
use Symfony\Contracts\HttpClient\HttpClientInterface;

class RateController {
    public function __construct(private ClientInterface $guzzle, private HttpClientInterface $http) {}
    public function show(PsrClient $psr) {
        $this->guzzle->request('GET', '/rates');
        $this->guzzle->requestAsync('GET', '/rates');
        $client = new Client(['timeout' => 2]);
        $client->post('/rates');
        Http::post('https://rates.example/today');
        Http::withToken($token)->timeout(3)->get('/rates');
        Http::async()->get('/rates');
        $this->http->request('GET', '/rates');
        $psr->sendRequest($request);
        curl_exec($handle);
        sleep(2);
        \sleep(2);
        wp_remote_get('https://rates.example/today');
        $this->sleep(2);
        $repository->get('/rates');
    }
    private function sleep(int $seconds) {}
}
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "blockingRequest:11 PHP ClientInterface->request",
            "blockingRequest:14 PHP Client->post",
            "blockingRequest:15 PHP Http::post",
            "blockingRequest:16 PHP Http::withToken->timeout->get",
            "blockingRequest:18 PHP HttpClientInterface->request",
            "blockingRequest:19 PHP ClientInterface->sendRequest",
            "blockingRequest:20 PHP curl_exec",
            "blockingRequest:21 PHP sleep",
            "blockingRequest:22 PHP sleep",
            "blockingRequest:23 PHP wp_remote_get",
        ]
    );
}

#[test]
fn tells_a_web_page_from_a_file() {
    let page_text = r"<?php
class RateController {
    private const RATES_URL = 'https://rates.example/today';
    public function show(string $path) {
        file_get_contents('https://rates.example/today');
        file_get_contents(self::RATES_URL);
        file_get_contents(self::RATES_URL . '?base=' . $base);
        file_get_contents(storage_path('app/rates.json'));
        file_get_contents($path);
        fopen('php://output', 'w');
    }
}
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "blockingRequest:5 PHP file_get_contents",
            "blockingRequest:6 PHP file_get_contents",
            "blockingRequest:7 PHP file_get_contents",
        ]
    );
}

#[test]
fn leaves_out_code_that_no_request_runs() {
    let page_text = r"<?php
namespace App\Jobs;

use Illuminate\Console\Command;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Support\Facades\{Artisan, Http, Schedule};
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Messenger\Attribute\AsMessageHandler;

class ReadRates implements ShouldQueue {
    public function handle() { Http::get('/rates'); }
}
class SyncRates extends Command {
    public function handle() { Http::get('/rates'); }
}
#[AsCommand('rates:import')]
class ImportRates {
    public function __invoke() { Http::get('/rates'); }
}
class RateHandlers {
    #[AsMessageHandler]
    public function read(RatesAsked $message) { Http::get('/rates'); }
    public function show() { Http::get('/rates'); }
}
Schedule::call(function () { Http::get('/rates'); })->daily();
Artisan::command('rates', function () { Http::get('/rates'); });
dispatch(function () { Http::get('/rates'); });
cache()->remember('rates', 60, fn () => Http::get('/rates'));
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "workerQueue:10 PHP ReadRates implements ShouldQueue",
            "workerQueue:21 PHP #[AsMessageHandler]",
            "blockingRequest:23 PHP Http::get",
            "workerQueue:25 PHP Schedule::call",
            "blockingRequest:28 PHP Http::get",
        ]
    );
}

#[test]
fn keeps_only_the_release_text_matches_of_a_parsed_file() {
    // name a folder `Deployment`, which repeats a namespace, and call `createQueue`, which is no function of PHP
    let script_text = "<?php\nexec('kubectl apply -f app.yml');\ncreateQueue('orders');\n";
    let source_files = [
        ("app/Deployment/Plan.php", script_text),
        ("deploy/production.php", script_text),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(list_checks(&read_result, source_files[0].0), Vec::<String>::new());
    assert_eq!(list_checks(&read_result, source_files[1].0), ["release:2"]);
}

#[test]
fn finds_a_pool_with_no_limit() {
    let page_text = r"<?php
use Illuminate\Http\Client\Pool;
use Illuminate\Support\Facades\Http;

Http::pool(fn (Pool $pool) => $urls->map(fn ($url) => $pool->get($url)));
Http::pool(fn (Pool $pool) => $urls->map(fn ($url) => $pool->get($url)), concurrency: 5);
Http::pool(fn (Pool $pool) => $urls->map(fn ($url) => $pool->get($url)), 5);
Http::pool(fn (Pool $pool) => $urls->take(5)->map(fn ($url) => $pool->get($url)));
Http::pool(fn (Pool $pool) => [$pool->get('/first'), $pool->get('/second')]);
Http::pool(fn (Pool $pool) => array_map(fn ($url) => $pool->get($url), $urls));
Http::pool(function (Pool $pool) use ($urls) { foreach ($urls as $url) { $pool->get($url); } });
Http::pool(function (Pool $pool) { foreach (['/first', '/second'] as $url) { $pool->get($url); } });
Http::batch(fn ($batch) => $urls->map(fn ($url) => $batch->get($url)))->send();
Http::batch(fn ($batch) => $urls->map(fn ($url) => $batch->get($url)))->concurrency(5)->send();
foreach ($urls->chunk(10) as $chunk) {
    Http::pool(fn (Pool $pool) => $chunk->map(fn ($url) => $pool->get($url)));
}
";
    let fan_outs: Vec<String> = list_page_checks(page_text)
        .into_iter()
        .filter(|check_line| check_line.starts_with("unboundedRead"))
        .collect();
    assert_eq!(
        fan_outs,
        [
            "unboundedRead:5 PHP Http::pool",
            "unboundedRead:10 PHP Http::pool",
            "unboundedRead:11 PHP Http::pool",
            "unboundedRead:13 PHP Http::batch->send",
        ]
    );
}

#[test]
fn finds_promises_for_every_element_of_a_list() {
    let page_text = r"<?php
use GuzzleHttp\Client;
use GuzzleHttp\Pool;
use GuzzleHttp\Promise\{EachPromise, Utils};
use Illuminate\Support\Facades\Concurrency;

function page(Client $client, array $urls) {
    $promises = [];
    foreach ($urls as $url) { $promises[] = $client->getAsync($url); }
    Utils::unwrap($promises);
    Utils::settle(array_map(fn ($url) => $client->getAsync($url), $urls))->wait();
    Utils::unwrap(['first' => $client->getAsync('/first'), 'second' => $client->getAsync('/second')]);
    $fixed = [];
    foreach (['/first', '/second'] as $url) { $fixed[] = $client->getAsync($url); }
    Utils::unwrap($fixed);
    foreach (array_chunk($urls, 10) as $chunk) {
        $some = [];
        foreach ($chunk as $url) { $some[] = $client->getAsync($url); }
        Utils::unwrap($some);
    }
    (new Pool($client, $requests, ['concurrency' => 5]))->promise()->wait();
    (new EachPromise($promises, ['concurrency' => 5]))->promise()->wait();
    Concurrency::run($tasks);
    Concurrency::run([fn () => 1, fn () => 2]);
}
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "unboundedRead:10 PHP Utils::unwrap",
            "unboundedRead:11 PHP Utils::settle",
            "unboundedRead:23 PHP Concurrency::run",
        ]
    );
}

#[test]
fn finds_the_calls_to_an_ai_model() {
    let page_text = r"<?php
namespace App\Services;

use Anthropic\Client as Anthropic;
use Aws\BedrockRuntime\BedrockRuntimeClient;
use Laravel\Ai\Contracts\Agent;
use Laravel\Ai\Embeddings;
use Laravel\Ai\Promptable;
use LLPhant\Chat\OpenAIChat;
use NeuronAI\Agent as NeuronAgent;
use OpenAI\Client;
use OpenAI\Laravel\Facades\OpenAI;
use Prism\Prism\Facades\Prism;
use Symfony\AI\Platform\PlatformInterface;
use function Laravel\Ai\agent;

class SalesCoach implements Agent { use Promptable; }
class Reviewer extends NeuronAgent {}
class Page {
    public function show(Client $openai, Anthropic $anthropic, PlatformInterface $platform, BedrockRuntimeClient $bedrock) {
        $openai->chat()->create($request);
        \OpenAI::client($key)->responses()->create($request);
        OpenAI::embeddings()->create($request);
        Prism::text()->using('openai', 'gpt-5')->withPrompt($prompt)->asText();
        (new OpenAIChat())->generateText($prompt);
        (new SalesCoach)->prompt($prompt);
        SalesCoach::make()->stream($prompt);
        agent(instructions: 'Read')->prompt($prompt);
        Embeddings::for([$prompt])->generate();
        $anthropic->messages->create($request);
        \Gemini::client($key)->generativeModel(model: 'pro')->generateContent($prompt);
        $bedrock->converse($request);
        $platform->invoke('gpt-5', $prompt);
        Reviewer::make()->chat($prompt);
        $openai->models()->list();
        $order->chat()->create();
    }
}
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "modelCall:21 PHP Client->chat->create",
            "modelCall:22 PHP OpenAI::client->responses->create",
            "modelCall:23 PHP OpenAI::embeddings->create",
            "modelCall:24 PHP Prism::text->using->withPrompt->asText",
            "modelCall:25 PHP OpenAIChat->generateText",
            "modelCall:26 PHP SalesCoach->prompt",
            "modelCall:27 PHP SalesCoach::make->stream",
            "modelCall:28 PHP agent->prompt",
            "modelCall:29 PHP Embeddings::for->generate",
            "modelCall:30 PHP Client->messages->create",
            "modelCall:31 PHP Gemini::client->generativeModel->generateContent",
            "modelCall:32 PHP BedrockRuntimeClient->converse",
            "modelCall:33 PHP PlatformInterface->invoke",
            "modelCall:34 PHP Reviewer::make->chat",
        ]
    );
}

#[test]
fn finds_the_ai_model_calls_of_wordpress() {
    let plugin_text = r"<?php
namespace Shop\Reports;

use WordPress\AiClient\AiClient;

function write_summary(string $prompt) {
    $builder = wp_ai_client_prompt($prompt)->using_temperature(0.2);
    if (!$builder->is_supported_for_text_generation()) {
        return null;
    }
    AiClient::prompt($prompt)->generateTexts(3);
    AiClient::generateImageResult($prompt);
    return wp_ai_client_prompt($prompt)->using_max_tokens(200)->generate_text();
}
";
    let plugin_path = "wp-content/plugins/shop/reports.php";
    let read_result = read_beside_models(&[(plugin_path, plugin_text)]);
    assert_eq!(
        list_checks(&read_result, plugin_path),
        [
            "modelCall:11 PHP AiClient::prompt->generateTexts",
            "modelCall:12 PHP AiClient::generateImageResult",
            "modelCall:13 PHP wp_ai_client_prompt->using_max_tokens->generate_text",
        ]
    );
}

#[test]
fn finds_a_wait_for_what_an_unread_function_returns() {
    let page_text = r"<?php
use GuzzleHttp\Promise\Utils;

Utils::unwrap(loadPromises());
Utils::unwrap($this->loadPromises());
Utils::unwrap([$client->getAsync('/first'), $client->getAsync('/second')]);
";
    assert_eq!(
        list_page_checks(page_text),
        ["unboundedRead:4 PHP Utils::unwrap", "unboundedRead:5 PHP Utils::unwrap",]
    );
}

#[test]
fn finds_the_web_clients_of_other_frameworks() {
    let page_text = r"<?php
use Cake\Http\Client as CakeClient;
use Config\Services;
use Joomla\CMS\Http\HttpFactory;
use Magento\Framework\HTTP\Client\Curl;
use OCP\Http\Client\IClientService;
use TYPO3\CMS\Core\Http\RequestFactory;
use yii\httpclient\Client as YiiClient;

class RateController {
    public function show(Curl $curl, IClientService $service, RequestFactory $requests, CakeClient $cake, YiiClient $yii) {
        $curl->get('/rates');
        $curl->getBody();
        $service->newClient()->get('/rates');
        $requests->request('/rates');
        $cake->post('/rates', ['base' => 'USD']);
        $yii->createRequest()->setUrl('/rates')->send();
        \Drupal::httpClient()->get('/rates');
        (new HttpFactory())->getHttp()->get('/rates');
        \Config\Services::curlrequest()->request('GET', '/rates');
        \Config\Services::request()->getGet('rates');
        $client = new SoapClient('/rates.wsdl');
        $client->__soapCall('rates', []);
    }
}
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "blockingRequest:12 PHP Curl->get",
            "blockingRequest:14 PHP IClientService->newClient->get",
            "blockingRequest:15 PHP RequestFactory->request",
            "blockingRequest:16 PHP Client->post",
            "blockingRequest:17 PHP Client->createRequest->setUrl->send",
            "blockingRequest:18 PHP Drupal::httpClient->get",
            "blockingRequest:19 PHP HttpFactory->getHttp->get",
            "blockingRequest:20 PHP Services::curlrequest->request",
            "blockingRequest:23 PHP SoapClient->__soapCall",
        ]
    );
}
