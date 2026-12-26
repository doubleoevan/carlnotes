// check that the secret finder reads the credentials that Bundler, RubyGems, Rails and MySQL take in commands and
// settings
import { expect, test } from "bun:test"
import { findSecretValues } from "./secretValues"

test.each([
	["Dockerfile", "ENV BUNDLE_GEMS__ACME__COM=1a2b3c4d:5e6f7a8b"],
	["Dockerfile", "ENV BUNDLE_GEMS__ACME__COM 1a2b3c4d:5e6f7a8b"],
	["Dockerfile", "RUN BUNDLE_GEMS__ACME__COM='1a2b3c4d:5e6f7a8b' bundle install"],
	["ci.yml", '  BUNDLE_GEMS__ACME__COM: "1a2b3c4d:5e6f7a8b"'],
	["app.json", '"BUNDLE_GEMS__ACME__COM": "1a2b3c4d:5e6f7a8b"'],
	["setup.rb", 'ENV["BUNDLE_GEMS__ACME__COM"] = "1a2b3c4d:5e6f7a8b"'],
	["setup.sh", "bundle config gems.acme.com 1a2b3c4d:5e6f7a8b"],
	["setup.sh", "bundle config set --global https://gems.acme.com/ruby/ 1a2b3c4d:5e6f7a8b"],
	["setup.sh", "bundle config set GEMS__ACME__COM 1a2b3c4d:5e6f7a8b"],
])("finds the credential of a private gem server in %s: %s", (filePath, settingText) => {
	expect(findSecretValues(settingText, filePath)).toEqual(["1a2b3c4d:5e6f7a8b"])
})

test.each([
	["ci.yml", `BUNDLE_GEMS__ACME__COM: \${{ secrets.GEM_SERVER_2 }}`],
	["ci.yml", "BUNDLE_WITHOUT: development:test2"],
	["ci.yml", "BUNDLE_BUILD__NOKOGIRI: --with-xml2-dir=/usr"],
	["ci.yml", "BUNDLE_LOCAL__RACK: ../forks/rack2"],
	["setup.sh", "bundle config set --local path vendor/bundle2"],
	["setup.sh", "bundle config build.nokogiri --with-xml2-dir=/usr"],
	["setup.sh", "bundle config set BUILD__NOKOGIRI --with-xml2-dir=/usr"],
	["setup.sh", 'bundle config gems.acme.com "$GEM_USER:$GEM_PASSWORD_2"'],
	["README.md", "bundle config gems.acme.com username:password"],
])("leaves a setting of Bundler in %s out that holds no credential: %s", (filePath, settingText) => {
	expect(findSecretValues(settingText, filePath)).toEqual([])
})

test.each([
	// a token as the user of a gem server's address
	["bin/setup", "gem sources --add https://a8Fq2LpX9vRtZ3mWkQ7c@gems.acme.com/"],
	["Dockerfile", "RUN gem install acme-kettle --source https://a8Fq2LpX9vRtZ3mWkQ7c@gems.acme.com/ruby/"],
	// a key that a script writes into its file
	["bin/setup", 'echo "a8Fq2LpX9vRtZ3mWkQ7c" > config/master.key'],
	["ci.yml", "- run: echo -n a8Fq2LpX9vRtZ3mWkQ7c > config/credentials/production.key"],
	// Rails' keys before a command and as an option of one
	["ci.yml", "- run: RAILS_MASTER_KEY=a8Fq2LpX9vRtZ3mWkQ7c bin/rails assets:precompile"],
	["bin/setup", "SECRET_KEY_BASE=a8Fq2LpX9vRtZ3mWkQ7c bin/rails db:migrate"],
	["bin/setup", "docker build --build-arg RAILS_MASTER_KEY=a8Fq2LpX9vRtZ3mWkQ7c ."],
	["bin/setup", "heroku config:set SECRET_KEY_BASE=a8Fq2LpX9vRtZ3mWkQ7c --app library"],
])("finds the key in %s: %s", (filePath, commandText) => {
	expect(findSecretValues(commandText, filePath)).toEqual(["a8Fq2LpX9vRtZ3mWkQ7c"])
})

test("finds the password in a command of MySQL and leaves a variable out", () => {
	expect(findSecretValues("mysql -u root -pTr0ub4dor library < library.sql", "bin/setup")).toEqual(["Tr0ub4dor"])
	expect(findSecretValues(`sh "mysqldump -h db -p'Tr0ub4dor' library"`, "db.rake")).toEqual(["Tr0ub4dor"])
	expect(findSecretValues('mysql -u root -p"$MYSQL_PASSWORD_2" library', "bin/setup")).toEqual([])
	expect(findSecretValues(`mysql -u root -p\${MYSQL_PASSWORD_2} library`, "bin/setup")).toEqual([])
})

test("leaves the public key in another service's address out", () => {
	const serviceAddress = "https://a8Fq2LpX9vRtZ3mWkQ7c@errors.acme.com/42"
	expect(findSecretValues(`export ERROR_ADDRESS=${serviceAddress}`, "bin/setup")).toEqual([])
	expect(findSecretValues(`bundle install && export ERROR_ADDRESS=${serviceAddress}`, "bin/setup")).toEqual([])
})

test.each([
	"BUNDLE_A__".repeat(20_000),
	`BUNDLE_A__B${" ".repeat(200_000)}`,
	"bundle config ".repeat(14_000),
	`bundle config ${"--a ".repeat(50_000)}`,
	`bundle config ${"a.".repeat(100_000)}`,
	`bundle config a.b${" ".repeat(200_000)}`,
	"bundle config a.b a ".repeat(10_000),
	`bundle config ${"A_".repeat(100_000)}`,
	"gem a https://".repeat(14_000),
	`gem ${"https://a".repeat(22_000)}`,
	"mysql -p".repeat(25_000),
	`mysql ${"-p ".repeat(66_000)}`,
	`echo ${"a".repeat(200_000)}`,
	`echo abcdefghijklmnop1${" ".repeat(200_000)}x`,
	"echo abcdefghijklmnop1 > a".repeat(7_600),
])("reads a long run of characters in linear time: row %#", (craftedText) => {
	const startedAt = performance.now()
	findSecretValues(craftedText, "long.sh")
	expect(performance.now() - startedAt).toBeLessThan(500)
})
