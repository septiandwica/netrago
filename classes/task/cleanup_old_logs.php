<?php
/**
 * Scheduled task to clean up old NetraGo proctoring logs and stale temporary files.
 *
 * @package    local_netrago
 * @copyright  2026 Tateta
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

namespace local_netrago\task;

defined('MOODLE_INTERNAL') || die();

/**
 * Scheduled task to purge proctoring snapshots older than configured retention days (default 90 days).
 */
class cleanup_old_logs extends \core\task\scheduled_task {

    /**
     * Get a descriptive name for this task (shown to admins).
     *
     * @return string
     */
    public function get_name() {
        return get_string('task_cleanup_old_logs', 'local_netrago');
    }

    /**
     * Execute the scheduled cleanup.
     */
    public function execute() {
        global $DB, $CFG;

        $retention = get_config('local_netrago', 'log_retention_days');
        $retentiondays = ($retention === false) ? 90 : (int)$retention;

        if ($retentiondays > 0) {
            require_once($CFG->dirroot . '/local/netrago/lib.php');
            $cutoff = time() - ($retentiondays * DAYSECS);
            $count = $DB->count_records_select('local_netrago_logs', 'timecreated < ?', [$cutoff]);
            if ($count > 0) {
                $rs = $DB->get_recordset_select('local_netrago_logs', 'timecreated < ?', [$cutoff], '', 'id, imagedata');
                foreach ($rs as $rec) {
                    if (!empty($rec->imagedata)) {
                        local_netrago_delete_snapshot_file($rec->imagedata);
                    }
                }
                $rs->close();
                $DB->delete_records_select('local_netrago_logs', 'timecreated < ?', [$cutoff]);
                mtrace("NetraGo Cleanup: Deleted {$count} proctoring log/snapshot records older than {$retentiondays} days.");
            } else {
                mtrace("NetraGo Cleanup: No proctoring records older than {$retentiondays} days found.");
            }
        } else {
            mtrace('NetraGo Cleanup: Auto-deletion of proctoring logs is disabled (retention = 0).');
        }

        // Also clean up stale temporary Side-Cam files older than 24 hours.
        $tempdir = $CFG->dataroot . '/temp';
        if (is_dir($tempdir)) {
            $tempcutoff = time() - DAYSECS;
            $deletedfiles = 0;
            $patterns = [
                $tempdir . '/netrago_mobile_*.json',
                $tempdir . '/netrago_mobile_frame_*.txt',
            ];
            foreach ($patterns as $pattern) {
                $files = glob($pattern);
                if (is_array($files)) {
                    foreach ($files as $file) {
                        if (is_file($file) && @filemtime($file) < $tempcutoff) {
                            if (@unlink($file)) {
                                $deletedfiles++;
                            }
                        }
                    }
                }
            }
            if ($deletedfiles > 0) {
                mtrace("NetraGo Cleanup: Removed {$deletedfiles} stale temporary Side-Cam files.");
            }
        }
    }
}
