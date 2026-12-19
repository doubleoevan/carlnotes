// the rollout command tests. a release command counts after shell prefixes, global options and quoted flags.
// a dry run or a printed example never counts
import { expect, test } from "bun:test"
import { isRolloutInstruction } from "./inspectionRollout"

test("Compose options can precede the forced rollout", () => {
	expect(isRolloutInstruction("docker compose -f worker.yml up -d --force-recreate archive")).toBe(true)
	expect(isRolloutInstruction("docker-compose --project-name=prod up --force-recreate")).toBe(true)
})
test("a release dry run cannot replace a worker", () => {
	// reject client and server dry runs across the supported CLIs
	expect(isRolloutInstruction("kubectl apply --dry-run=client -f worker.yaml")).toBe(false)
	expect(isRolloutInstruction("kubectl rollout restart deployment/archive --dry-run=server")).toBe(false)
	expect(isRolloutInstruction("helm upgrade app ./chart --dry-run")).toBe(false)
	expect(isRolloutInstruction("docker compose --dry-run up --force-recreate")).toBe(false)
})

test.each([
	"sudo -n kubectl rollout restart deployment/worker",
	"sudo -u deployer -n helm upgrade release chart",
	"sudo --user=deployer aws --region us-east-1 ecs update-service",
	"KUBECONFIG=x kubectl apply -f k8s/",
	'if [ -n "$X" ]; then kubectl rollout restart deploy/w',
	"aws --region us-east-1 ecs update-service",
	"helm --kube-context prod upgrade release chart",
	"flyctl --access-token value deploy",
])("a rollout can follow a shell prefix or a global option in %s", (commandLine) => {
	expect(isRolloutInstruction(commandLine)).toBe(true)
	expect(isRolloutInstruction(`echo "${commandLine.replaceAll('"', "'")}"`)).toBe(false)
	expect(isRolloutInstruction(`${commandLine} --dry-run`)).toBe(false)
})

test("quoted rollout flags keep their meaning without running printed examples", () => {
	// read a quoted flag as the shell passes it. a printed command never counts
	expect(isRolloutInstruction('kubectl apply "--dry-run=client" -f worker.yaml')).toBe(false)
	expect(isRolloutInstruction("helm upgrade app ./chart '--dry-run'")).toBe(false)
	expect(isRolloutInstruction('kubectl apply --dry-run="server" -f worker.yaml')).toBe(false)
	expect(isRolloutInstruction('kubectl apply --dry-run="false" -f worker.yaml')).toBe(true)
	expect(isRolloutInstruction('docker compose up "--force-recreate"')).toBe(true)
	expect(isRolloutInstruction('echo "kubectl apply -f job.yaml"')).toBe(false)
})
