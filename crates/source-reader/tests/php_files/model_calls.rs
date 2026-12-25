//! Checks the calls to AI models.

use crate::projects::{list_page_checks, read_beside_models};
use crate::support::list_checks;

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
            "modelCall:22 PHP Client->responses->create",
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
fn finds_the_less_common_calls_to_an_ai_model() {
    let page_text = r"<?php
namespace App\Services;

use Illuminate\Support\Str;
use Laravel\Ai\Classification;
use Laravel\Ai\Embeddings;
use Laravel\Ai\Reranking;
use LLPhant\Audio\OpenAIAudio;
use LLPhant\Chat\OpenAIChat;
use LLPhant\Image\OpenAIImage;
use LLPhant\Query\SemanticSearch\QuestionAnswering;
use NeuronAI\RAG\RAG;
use OpenAI\Laravel\Facades\OpenAI;
use Prism\Prism\Facades\Prism;
use Symfony\AI\Store\Document\VectorizerInterface;
use Symfony\AI\Store\Reranker\RerankerInterface;

class Manual extends RAG {}
class Page {
    public function show(VectorizerInterface $vectorizer, RerankerInterface $reranker, QuestionAnswering $answering) {
        Classification::of($text)->question('spam', $question)->timeout(5)->classify(provider: 'openai');
        Reranking::of($documents)->limit(5)->rerank($text);
        Embeddings::for([$text])->queue();
        Str::of($text)->toEmbeddings();
        str($text)->summarize();
        OpenAI::images()->edit($request);
        OpenAI::decisions()->create($request);
        \OpenAI::factory()->withApiKey($key)->withHttpClient($http)->make()->chat()->create($request);
        $openai = \OpenAI::factory()->withApiKey($key)->make();
        $openai->audio()->translate($request);
        $claude = new \Anthropic\Client();
        $claude->beta->messages->toolRunner($request);
        Prism::moderation()->using('openai', 'omni')->withInput($text)->asModeration();
        (new OpenAIChat())->generateTextOrReturnFunctionToCall($text);
        (new OpenAIImage())->generateImage($text);
        (new OpenAIAudio())->transcribe($path);
        $answering->answerQuestion($text);
        $chat = \Gemini::client($key)->generativeModel(model: 'pro')->startChat();
        $chat->sendMessage($text);
        Manual::make()->chat($text);
        $vectorizer->vectorize($text);
        $reranker->rerank($text, $documents);
        \OpenAI::client($key)->files()->list();
        \OpenAI::factory()->withApiKey($key)->make()->vectorStores()->create($request);
    }
}
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "modelCall:21 PHP Classification::of->question->timeout->classify",
            "modelCall:22 PHP Reranking::of->limit->rerank",
            "modelCall:23 PHP Embeddings::for->queue",
            "modelCall:24 PHP Str::of->toEmbeddings",
            "modelCall:25 PHP str->summarize",
            "modelCall:26 PHP OpenAI::images->edit",
            "modelCall:27 PHP OpenAI::decisions->create",
            "modelCall:28 PHP Client->chat->create",
            "modelCall:30 PHP Client->audio->translate",
            "modelCall:32 PHP Client->beta->messages->toolRunner",
            "modelCall:33 PHP Prism::moderation->using->withInput->asModeration",
            "modelCall:34 PHP OpenAIChat->generateTextOrReturnFunctionToCall",
            "modelCall:35 PHP OpenAIImage->generateImage",
            "modelCall:36 PHP OpenAIAudio->transcribe",
            "modelCall:37 PHP QuestionAnswering->answerQuestion",
            "modelCall:39 PHP Gemini::client->generativeModel->startChat->sendMessage",
            "modelCall:40 PHP Manual::make->chat",
            "modelCall:41 PHP VectorizerInterface->vectorize",
            "modelCall:42 PHP RerankerInterface->rerank",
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
