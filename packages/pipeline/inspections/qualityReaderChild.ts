import { runQualityStaticChecks } from "./qualityStaticChecks"
import { serveStaticChecksInChildProcess } from "./staticChecksReaderProcess"

serveStaticChecksInChildProcess(runQualityStaticChecks)
