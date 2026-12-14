import {startJobs,runArchive} from "./jobs.js"
import {startRender} from "./render.js"
import {fast,slow} from "./isolated.js"
import {tasks} from "shop-tasks"
const main={startJobs,runArchive,startRender,fast,slow}
main[process.argv[2]](tasks)
