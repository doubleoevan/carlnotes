//! Checks which calls of Ruby ask an AI model.

use crate::projects::{SERVICE_PATH, find_checked_statements, read_beside_models};
use crate::support::list_checks;

/// Lists calls that ask a model, at least one for each client.
const MODEL_CALLS: [&str; 40] = [
    // the client of OpenAI's community, whose methods take the parameters themselves
    "client = OpenAI::Client.new(access_token: customer.key); client.chat(parameters: customer.question)",
    "OpenAI::Client.new.embeddings(parameters: customer.question)",
    "OpenAI::Client.new.completions(parameters: customer.question)",
    "OpenAI::Client.new.moderations(parameters: customer.question)",
    "OpenAI::Client.new.audio.transcribe(parameters: customer.question)",
    "OpenAI::Client.new.images.generate(parameters: customer.question)",
    "OpenAI::Client.new.images.variations(parameters: customer.question)",
    "OpenAI::Client.new.runs.create(thread_id: \"a\")",
    // the client of OpenAI
    "OpenAI::Client.new.chat.completions.create(messages: customer.questions)",
    "OpenAI::Client.new.chat.completions.stream(messages: customer.questions)",
    "OpenAI::Client.new.responses.create(input: customer.question)",
    "OpenAI::Client.new.embeddings.create(input: customer.question)",
    "OpenAI::Client.new.audio.speech.create(input: customer.question)",
    "OpenAI::Client.new.images.generate(prompt: customer.question)",
    // both clients of Anthropic
    "Anthropic::Client.new.messages.create(messages: customer.questions)",
    "Anthropic::Client.new.messages.stream(messages: customer.questions)",
    "Anthropic::Client.new.beta.messages.tool_runner(messages: customer.questions)",
    "Anthropic::BedrockClient.new.messages.create(messages: customer.questions)",
    "Anthropic::VertexClient.new.messages.create(messages: customer.questions)",
    "Anthropic::Client.new.messages(parameters: customer.question)",
    // RubyLLM
    "RubyLLM.chat.ask(customer.question)",
    "chat = RubyLLM.chat(provider: :ollama).with_temperature(0.2); chat.ask(customer.question)",
    "RubyLLM.embed(customer.question)",
    "RubyLLM.paint(customer.question)",
    // Bedrock
    "Aws::BedrockRuntime::Client.new.converse(messages: customer.questions)",
    "Aws::BedrockRuntime::Client.new.invoke_model(body: customer.question)",
    "Aws::BedrockAgentRuntime::Client.new.invoke_agent(input_text: customer.question)",
    // Langchain.rb
    "Langchain::LLM::OpenAI.new(api_key: customer.key).chat(messages: customer.questions)",
    "Langchain::LLM::Anthropic.new(api_key: customer.key).complete(prompt: customer.question)",
    "Langchain::LLM::Ollama.new.embed(text: customer.question)",
    "Langchain::Assistant.new(llm: customer.llm).add_message_and_run!(content: customer.question)",
    // the other clients
    "Gemini.new(credentials: customer.key).generate_content(contents: customer.question)",
    "Gemini.new(credentials: customer.key).stream_generate_content(contents: customer.question)",
    "OmniAI.chat(customer.question)",
    "OmniAI.client.embed(customer.question)",
    "OmniAI::OpenAI::Client.new.chat(customer.question)",
    "OmniAI::Google::Client.new.transcribe(customer.question)",
    // a call in a block and one whose result the code goes on with
    "Rails.cache.fetch(\"answer\") { RubyLLM.chat.ask(customer.question) }",
    "text = RubyLLM.chat.ask(customer.question).content",
    "customer.questions.each { |question| OpenAI::Client.new.chat(parameters: question) }",
];

/// Lists calls that prepare a request to a model or that have the name of one.
const OTHER_MODEL_CALLS: [&str; 12] = [
    "OpenAI::Client.new(access_token: customer.key)",
    "OpenAI::Client.new.chat",
    "OpenAI::Client.new.embeddings",
    "OpenAI::Client.new.models.list",
    "OpenAI::Client.new.files.create(file: customer.file)",
    "Anthropic::Client.new.messages",
    "Anthropic::Client.new.messages.count_tokens(messages: customer.questions)",
    "RubyLLM.chat",
    "RubyLLM.models.all",
    "Langchain::LLM::OpenAI.new(api_key: customer.key)",
    "customer.chat(parameters: customer.question)",
    "customer.ask(customer.question)",
];

#[test]
fn finds_each_call_that_asks_a_model() {
    let found_calls = find_checked_statements(&MODEL_CALLS, "modelCall", |tested_statement| {
        tested_statement.to_owned()
    });
    assert_eq!(found_calls, MODEL_CALLS);
}

#[test]
fn leaves_out_calls_that_ask_no_model() {
    let found_calls = find_checked_statements(&OTHER_MODEL_CALLS, "modelCall", |tested_statement| {
        tested_statement.to_owned()
    });
    assert_eq!(found_calls, Vec::<&str>::new());
}

#[test]
fn finds_the_calls_of_a_class_that_a_library_lets_ask_a_model() {
    let service_text = "class RentalReport
  include Raix::ChatCompletion

  def write(customer)
    Chat.find(customer.chat_id).ask(customer.question)
    SupportAgent.new.ask(customer.question)
    chat_completion(params: { temperature: 0.2 })
    Rental.find(customer.rental_id).ask(customer.question)
  end
end
";
    let read_result = read_beside_models(&[
        (
            "app/models/chat.rb",
            "class Chat < ApplicationRecord\n  acts_as_chat\nend\n",
        ),
        (
            "app/agents/support_agent.rb",
            "class SupportAgent < RubyLLM::Agent\nend\n",
        ),
        (SERVICE_PATH, service_text),
    ]);
    assert_eq!(
        list_checks(&read_result, SERVICE_PATH),
        [
            "modelCall:5 Ruby Chat.ask",
            "modelCall:6 Ruby SupportAgent.ask",
            "modelCall:7 Ruby RentalReport.chat_completion",
        ]
    );
}
