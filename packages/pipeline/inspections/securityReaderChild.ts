import { runSecurityStaticChecks } from "./securityStaticChecks"
import { serveStaticChecksInChildProcess } from "./staticChecksReaderProcess"

serveStaticChecksInChildProcess(runSecurityStaticChecks)
