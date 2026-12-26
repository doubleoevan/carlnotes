// check that the secret finder reads the keys and passwords in the forms that only Ruby has
import { expect, test } from "bun:test"
import { findSecretValues } from "./secretValues"

test.each([
	// a call that takes a key with no name beside it
	'JWT.encode(payload, "a8Fq2LpX9vRtZ3mWkQ7c", "HS256")',
	'JWT.decode(token, "a8Fq2LpX9vRtZ3mWkQ7c", true, algorithm: "HS256")',
	'OpenSSL::HMAC.hexdigest("SHA256", "a8Fq2LpX9vRtZ3mWkQ7c", payload)',
	'ActiveSupport::MessageEncryptor.new("a8Fq2LpX9vRtZ3mWkQ7c")',
	"ActiveSupport::MessageVerifier.new('a8Fq2LpX9vRtZ3mWkQ7c')",
	'Aws::Credentials.new(access_key_id, "a8Fq2LpX9vRtZ3mWkQ7c")',
	'Twilio::REST::Client.new(account_sid, "a8Fq2LpX9vRtZ3mWkQ7c")',
	'provider :github, "library", "a8Fq2LpX9vRtZ3mWkQ7c"',
	'config.omniauth :github, "library", "a8Fq2LpX9vRtZ3mWkQ7c", scope: "user"',
	'connection.request :authorization, "Bearer", "a8Fq2LpX9vRtZ3mWkQ7c"',
	'set :session_secret, "a8Fq2LpX9vRtZ3mWkQ7c"',
	// a comparison with what a request sends
	'head :forbidden unless params[:token] == "a8Fq2LpX9vRtZ3mWkQ7c"',
	'ActiveSupport::SecurityUtils.secure_compare(params[:token], "a8Fq2LpX9vRtZ3mWkQ7c")',
	// a fallback, the pepper of Devise, and a block and a method that return the key
	'factory(:reader) { api_token { "a8Fq2LpX9vRtZ3mWkQ7c" } }',
	'ENV["API_KEY"].presence || "a8Fq2LpX9vRtZ3mWkQ7c"',
	'ENV.fetch("API_KEY").presence || "a8Fq2LpX9vRtZ3mWkQ7c"',
	'config.pepper = "a8Fq2LpX9vRtZ3mWkQ7c"',
	'def self.api_key = "a8Fq2LpX9vRtZ3mWkQ7c"',
	'def api_key\n  "a8Fq2LpX9vRtZ3mWkQ7c"\nend',
	'credentials.dig(:maps, :api_key) || "a8Fq2LpX9vRtZ3mWkQ7c"',
	'options[:api_key].presence || "a8Fq2LpX9vRtZ3mWkQ7c"',
	// a call with no parentheses, and one with a call or a hash before the key
	'JWT.encode payload, "a8Fq2LpX9vRtZ3mWkQ7c", "HS256"',
	'JWT.encode({ id: reader.id, exp: 1.day.from_now.to_i }, "a8Fq2LpX9vRtZ3mWkQ7c", "HS256")',
	'OpenSSL::HMAC.hexdigest(OpenSSL::Digest.new("sha256"), "a8Fq2LpX9vRtZ3mWkQ7c", payload)',
	// a text after a percent sign
	"API_KEY = %q(a8Fq2LpX9vRtZ3mWkQ7c)",
	'ENV["API_KEY"] ||= %q[a8Fq2LpX9vRtZ3mWkQ7c]',
])("finds the key in Ruby: %s", (settingText) => {
	expect(findSecretValues(settingText, "app/services/loan_service.rb")).toEqual(["a8Fq2LpX9vRtZ3mWkQ7c"])
})

test.each([
	// a login with no parentheses, a comparison, a block and the address of a Redis server, which has no user
	'request.basic_auth "orders", "Tr0ub4dor"',
	'connection.request :authorization, :basic, "orders", "Tr0ub4dor"',
	'name == "orders" && password == "Tr0ub4dor"',
	'password { "Tr0ub4dor" }',
	'Redis.new(url: "redis://:Tr0ub4dor@redis.internal:6379")',
	'File.write(".env", <<~SETTINGS)\n  DB_PASSWORD=Tr0ub4dor\nSETTINGS',
	'File.write(".env", <<~settings)\n  DB_PASSWORD=Tr0ub4dor\nsettings',
	// the password as one of many arguments of a server's call, and of an encrypted key
	'PG.connect("db.internal", 5432, nil, nil, "library", "library", "Tr0ub4dor")',
	'Net::SMTP.start("smtp.library.org", 587, "library.org", "library", "Tr0ub4dor", :login)',
	'Net::FTP.open("ftp.library.org", "library", "Tr0ub4dor") { |ftp| ftp.list }',
	'OpenSSL::PKey::RSA.new(File.read("library.pem"), "Tr0ub4dor")',
	'set :password, "Tr0ub4dor"',
	// a comparison of the user and the password together, and one that takes the same time for each value
	'[user, password] == ["library", "Tr0ub4dor"]',
	'ActiveSupport::SecurityUtils.secure_compare(password, "Tr0ub4dor")',
	'secure_compare(::Digest::SHA256.hexdigest(password), ::Digest::SHA256.hexdigest("Tr0ub4dor"))',
	// a text after a percent sign with each delimiter, and one word of a list
	"DB_PASSWORD = %q[Tr0ub4dor]",
	"DB_PASSWORD = %Q{Tr0ub4dor}",
	"DB_PASSWORD = %(Tr0ub4dor)",
	"DB_PASSWORD = %q<Tr0ub4dor>",
	"DB_PASSWORD = %q|Tr0ub4dor|",
	"DB_PASSWORD = %q!Tr0ub4dor!",
	"DB_PASSWORD = %w[Tr0ub4dor].first",
	// a password in the address of the public gem server
	'source "https://library:Tr0ub4dor@rubygems.org"',
	// the address of a gem server that a format fills in
	'source "https://%s@gems.library.org/" % "Tr0ub4dor"',
	'source "https://%s:%s@gems.library.org/" % ["library", "Tr0ub4dor"]',
	'URI::HTTPS.build(host: "gems.library.org", userinfo: "Tr0ub4dor")',
])("finds the password in Ruby: %s", (settingText) => {
	expect(findSecretValues(settingText, "app.rb")).toEqual(["Tr0ub4dor"])
})

test("finds a password that is a number, and leaves out a number that says something about passwords", () => {
	expect(findSecretValues("PIN_PASSWORD = 84019375\n", "config/pins.rb")).toEqual(["84019375"])
	expect(findSecretValues("MAX_PASSWORD_AGE = 7776000\n", "config/pins.rb")).toEqual([])
})

test("finds the key that a page compares", () => {
	const tokenComparison = 'if params[:token] == "a8Fq2LpX9vRtZ3mWkQ7c"'
	expect(findSecretValues(`<% ${tokenComparison} %>`, "show.html.erb")).toEqual(["a8Fq2LpX9vRtZ3mWkQ7c"])
	expect(findSecretValues(`- ${tokenComparison}`, "show.html.haml")).toEqual(["a8Fq2LpX9vRtZ3mWkQ7c"])
	expect(findSecretValues(`- ${tokenComparison}`, "show.html.slim")).toEqual(["a8Fq2LpX9vRtZ3mWkQ7c"])
})

test.each([
	// a list of names, a message after a symbol, a format with no credential and a key that another call reads
	"PASSWORD_FIELDS = %w[password_digest reset_token2]",
	'replies[:password] || "235 2.7.0 Authentication successful"',
	'"https://%s@gems.library.org/" % ENV["GEM_TOKEN_2"]',
	'JWT.decode(token, OpenSSL::PKey::RSA.new(File.read("library2.pem")), true)',
	// the apostrophe of a comment opens no text
	"#don't rename this\npassword = reader_password_2\n",
])("leaves the code in Ruby out: %s", (settingText) => {
	expect(findSecretValues(settingText, "app.rb")).toEqual([])
})

test.each([
	"password => ".repeat(17_000),
	"password == ".repeat(17_000),
	"JWT.encode(".repeat(18_000),
	`JWT.encode(${" ".repeat(200_000)}x`,
	`set :token,${" ".repeat(200_000)}x`,
	'provider :a, "b", '.repeat(11_000),
	`def token${" ".repeat(200_000)}x`,
	`def token\n${" ".repeat(200_000)}x`,
	`JWT.encode(${"{JWT.encode(".repeat(17_000)}`,
	`JWT.encode(${"(a)".repeat(66_000)}`,
	`PG.connect(${`a,${" ".repeat(28_000)}`.repeat(7)}x`,
	"PG.connect(a,a,a,a,a,a,".repeat(8_500),
	`secure_compare(${"passw".repeat(40_000)}`,
	"secure_compare(password,a".repeat(8_000),
	`[a, password] == ["${"a".repeat(200_000)}`,
	"[a,".repeat(66_000),
	"://%s@".repeat(33_000),
	`"://%s@a" %${" ".repeat(200_000)}x`,
	"password = %q[".repeat(14_000),
	`password = %w[${"a".repeat(200_000)}`,
	`password${" ".repeat(200_000)}x`,
	`:password]${" ".repeat(200_000)}x`,
])("reads a long run of characters in linear time: row %#", (craftedText) => {
	const startedAt = performance.now()
	findSecretValues(craftedText, "long.rb")
	expect(performance.now() - startedAt).toBeLessThan(500)
})
