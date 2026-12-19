import { incrementalClonePaths } from "./incrementalClonePaths"
import { serveStaticChecksInChildProcess } from "./staticChecksReaderProcess"

serveStaticChecksInChildProcess(incrementalClonePaths)
