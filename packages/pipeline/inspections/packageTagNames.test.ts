// the part of a package's name that a repository, a tag or a changelog heading can have
import { expect, test } from "bun:test"
import { toLastNamePart } from "./packageTagNames"

test.each([
	["next", "next"],
	["@babel/core", "core"],
	["github.com/redis/go-redis/v9", "go-redis"],
	["gopkg.in/yaml.v3", "yaml"],
	["org.apache.kafka:kafka-clients", "kafka-clients"],
	["@acme/v2", "v2"],
	["acme/v2", "v2"],
])("the last name of %s is %s", (packageName, lastName) => {
	expect(toLastNamePart(packageName)).toBe(lastName)
})
