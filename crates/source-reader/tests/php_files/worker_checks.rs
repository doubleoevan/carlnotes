//! Checks the classes and the calls that run on a queue or on a schedule.

use crate::projects::{list_page_checks, read_beside_models};
use crate::support::list_checks;

#[test]
fn finds_the_workers_and_the_schedules() {
    let page_text = r"<?php
namespace App;

use App\Jobs\{BaseJob, ReadRates};
use Illuminate\Console\Scheduling\Schedule;
use PhpAmqpLib\Channel\AMQPChannel;
use Symfony\Component\Scheduler\Attribute\AsCronTask;

class SendMail extends BaseJob {}
interface Job extends \Illuminate\Contracts\Queue\ShouldQueue {}
class PlainMail {}
#[AsCronTask('0 6 * * *')]
class CleanUp { public function __invoke() {} }
class Kernel {
    protected function schedule(Schedule $schedule, AMQPChannel $channel) {
        $schedule->job(new ReadRates)->everyFiveMinutes();
        $channel->basic_consume('mail');
    }
}
";
    let job_text = r"<?php
namespace App\Jobs;

use Illuminate\Contracts\Queue\ShouldQueue;

abstract class BaseJob implements ShouldQueue {}
";
    let read_result = read_beside_models(&[("app/Jobs/BaseJob.php", job_text), ("app/Kernel.php", page_text)]);
    assert_eq!(
        list_checks(&read_result, "app/Kernel.php"),
        [
            "workerQueue:9 PHP SendMail implements ShouldQueue",
            "workerQueue:12 PHP #[AsCronTask]",
            "workerQueue:16 PHP Schedule->job",
            "workerQueue:17 PHP AMQPChannel->basic_consume",
        ]
    );
}

#[test]
fn finds_the_schedules_of_wordpress() {
    let plugin_text = r"<?php
function plan_reports() {
    wp_schedule_event(time(), 'daily', 'shop_report');
    wp_schedule_single_event(time() + 60, 'shop_report');
    as_enqueue_async_action('shop_report');
    as_schedule_recurring_action(time(), 3600, 'shop_report');
    wp_next_scheduled('shop_report');
    as_schedule_single_action(time(), 'shop_report');
}
";
    let plugin_path = "wp-content/plugins/shop/shop.php";
    let read_result = read_beside_models(&[(plugin_path, plugin_text)]);
    assert_eq!(
        list_checks(&read_result, plugin_path),
        [
            "workerQueue:3 PHP wp_schedule_event",
            "workerQueue:4 PHP wp_schedule_single_event",
            "workerQueue:5 PHP as_enqueue_async_action",
            "workerQueue:6 PHP as_schedule_recurring_action",
            "workerQueue:8 PHP as_schedule_single_action",
        ]
    );

    // declare a function with the same name in the project, which is another function
    let own_text = "<?php\nfunction as_enqueue_async_action($name) {}\n";
    let read_result = read_beside_models(&[
        (plugin_path, "<?php\nas_enqueue_async_action('shop_report');\n"),
        ("wp-content/plugins/shop/actions.php", own_text),
    ]);
    assert_eq!(list_checks(&read_result, plugin_path), Vec::<String>::new());
}

#[test]
fn finds_the_workers_of_other_frameworks() {
    let page_text = r"<?php
namespace App\Jobs;

use Drupal\Core\Queue\QueueWorkerBase;
use OCP\BackgroundJob\TimedJob;
use yii\console\Controller;
use yii\queue\JobInterface;

class ReadRates implements JobInterface {
    public function execute($queue) { file_get_contents('https://rates.example/today'); }
}
class RateJob extends TimedJob {
    protected function run($argument) { sleep(2); }
}
class RateWorker extends QueueWorkerBase {
    public function processItem($data) { sleep(2); }
}
class rates extends \core\task\scheduled_task {
    public function execute() { sleep(2); }
}
class RateController extends Controller {
    public function actionImport() { sleep(2); }
}
";
    assert_eq!(
        list_page_checks(page_text),
        [
            "workerQueue:9 PHP ReadRates implements JobInterface",
            "workerQueue:12 PHP RateJob implements TimedJob",
            "workerQueue:15 PHP RateWorker implements QueueWorkerBase",
            "workerQueue:18 PHP rates implements scheduled_task",
        ]
    );
}
