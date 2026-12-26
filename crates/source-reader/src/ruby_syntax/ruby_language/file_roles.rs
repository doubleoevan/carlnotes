//! Tells what the path of a Ruby file says about the code in it.

use crate::repository_path::find_outer_folder;
use crate::untyped_languages::name_roles::ClassRoles;

/// Lists the files and the folders whose code changes the tables of a database once, or fills them for development or
/// for tests.
const SETUP_PATHS: [&str; 11] = [
    "db/data/",
    "db/migrate/",
    "db/migrations/",
    "db/post_migrate/",
    "db/seeds.rb",
    "db/seeds/",
    "spec/factories.rb",
    "spec/factories/",
    "test/factories.rb",
    "test/factories/",
    "testing_support/factories/",
];

/// Lists the folders whose code runs outside a request: the workers of a queue, the commands, the tasks of Rake and what
/// an app runs once at its start.
const BACKGROUND_FOLDERS: [&str; 10] = [
    "app/consumers/",
    "app/jobs/",
    "app/sidekiq/",
    "app/workers/",
    "bin/",
    "config/",
    "exe/",
    "lib/tasks/",
    "script/",
    "scripts/",
];

/// Starts the path of each file that holds the routes of an app.
const ROUTES_START: &str = "config/routes";

/// Ends the paths of the files that hold tasks of Rake or of Capistrano.
const TASK_FILE_ENDINGS: [&str; 4] = [".rake", "Rakefile", "Capfile", "config/deploy.rb"];

/// Names the folder with Capistrano's settings of each server.
const DEPLOY_FOLDER: &str = "config/deploy/";

/// Returns the roles that each class and each function of a file has by its path.
pub(super) fn find_path_roles(file_path: &str) -> ClassRoles {
    let is_in_folder = |path_part: &&str| find_outer_folder(file_path, path_part).is_some();
    if SETUP_PATHS.iter().any(is_in_folder) {
        return ClassRoles::SETS_UP_DATABASE;
    }

    // look only at the folders at the top of an app or a gem. `app/services/config/` is a folder of a request's code
    let is_background_folder = |folder_path: &&str| {
        let outer_folder = find_outer_folder(file_path, folder_path);
        outer_folder.is_some_and(|outer_folder| {
            let mut outer_names = outer_folder.split('/');
            !outer_names.any(|folder_name| matches!(folder_name, "app" | "lib"))
        })
    };

    // leave out the routes, whose blocks run in a request
    let is_background_file = BACKGROUND_FOLDERS.iter().any(is_background_folder) && !is_in_folder(&ROUTES_START);
    if is_background_file || is_task_file(file_path) {
        ClassRoles::BACKGROUND
    } else {
        ClassRoles::default()
    }
}

/// Says whether a file holds tasks of Rake or of Capistrano. The methods of the two, such as `namespace` and `server`,
/// are methods of other gems elsewhere.
pub(super) fn is_task_file(file_path: &str) -> bool {
    let mut task_endings = TASK_FILE_ENDINGS.iter();
    task_endings.any(|file_ending| file_path.ends_with(file_ending))
        || find_outer_folder(file_path, DEPLOY_FOLDER).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_files_that_set_up_a_database() {
        for (file_path, is_setup_file) in [
            ("db/migrate/20260101000000_add_rentals.rb", true),
            ("engines/fleet/db/seeds.rb", true),
            ("spec/factories/rentals.rb", true),
            ("app/factories/rental_factory.rb", false),
            ("lib/mydb/seeds.rb", false),
        ] {
            let has_role = find_path_roles(file_path).has(ClassRoles::SETS_UP_DATABASE);
            assert_eq!(has_role, is_setup_file, "{file_path}");
        }
    }

    #[test]
    fn knows_the_files_that_run_outside_a_request() {
        for (file_path, is_background_file) in [
            ("lib/tasks/rates.rake", true),
            ("Rakefile", true),
            ("engines/fleet/app/jobs/fleet/import.rb", true),
            ("script/count.rb", true),
            ("config/initializers/rates.rb", true),
            ("config/routes.rb", false),
            ("config/routes/api.rb", false),
            ("app/services/config/rates.rb", false),
            ("lib/rates/bin/client.rb", false),
            ("app/controllers/rates_controller.rb", false),
        ] {
            let has_role = find_path_roles(file_path).has(ClassRoles::BACKGROUND);
            assert_eq!(has_role, is_background_file, "{file_path}");
        }
    }
}
