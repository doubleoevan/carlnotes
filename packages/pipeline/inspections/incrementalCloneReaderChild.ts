import { incrementalClonePaths } from "./inspectionClonePairs"
import { serveStaticChecksInChildProcess } from "./staticChecksReaderProcess"

serveStaticChecksInChildProcess(incrementalClonePaths)
