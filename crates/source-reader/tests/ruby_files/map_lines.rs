//! Checks the lines that the repository map lists for routes and queries.

use source_reader::read_result::ReadResult;

use crate::support::{find_reading, list_references, read_files, read_selected};

/// Lists the lines of a file's routes.
fn list_routes(read_result: &ReadResult, file_path: &str) -> Vec<usize> {
    find_reading(read_result, file_path).source_file.routes.clone()
}

#[test]
fn tells_routes_and_queries_from_other_calls() {
    let read_result = read_files(
        "performance",
        &[
            (
                "config/routes.rb",
                "Rails.application.routes.draw do\n  get \"/rentals\", to: \"rentals#index\"\nend\n",
            ),
            ("app/models/rental.rb", "class Rental < ApplicationRecord\nend\n"),
            (
                "app/services/rates.rb",
                "class Rates\n  def read(cache, params, client, id)\n    cache.get(\"rentals\")\n    params.fetch(:page)\n    Rental.find(id)\n    client.get(\"/rates\")\n  end\nend\n",
            ),
        ],
    );
    let rates_file = &find_reading(&read_result, "app/services/rates.rb").source_file;
    assert_eq!(list_routes(&read_result, "config/routes.rb"), [2]);
    assert_eq!(rates_file.queries, [5]);
    assert!(rates_file.routes.is_empty());
}

#[test]
fn lists_a_query_that_a_template_runs() {
    let controller_text = "class RentalsController < ApplicationController
  def index
    @rentals = Rental.late.where(shop_id: params[:shop_id])
    @rentals = @rentals.limit(20)
    @rental = Rental.new
  end

  def show
    @rental = Rental.find(params[:id])
    @bikes = @rental.bikes
    @photos = @rental.photos.order(:id)
  end
end
";
    let model_text = "class Rental < ApplicationRecord
  has_many :bikes
  has_many :photos
  scope :late, -> { where(late: true) }
  def self.open = where(open: true)
end
";
    let read_result = read_files(
        "performance",
        &[
            ("app/controllers/rentals_controller.rb", controller_text),
            ("app/models/rental.rb", model_text),
        ],
    );
    let list_queries = |file_path| find_reading(&read_result, file_path).source_file.queries.clone();
    assert_eq!(list_queries("app/controllers/rentals_controller.rb"), [4, 9, 11]);
    assert_eq!(list_queries("app/models/rental.rb"), Vec::<usize>::new());
}

#[test]
fn links_the_routes_of_rails_to_their_controllers() {
    let route_code = "\
Rails.application.routes.draw do
  root \"home#index\"
  get \"about\" => \"pages#about\"
  get \"rentals/export\"
  resource :profile
  resources :bikes, controller: \"fleet/bikes\"
  namespace :admin do
    resources :rentals, :shops, only: [:index]
    get \"totals\", to: \"totals#show\", as: :totals
  end
  scope module: \"partners\", path: \"partners\" do
    resources :offers do
      member { post :accept }
      resources :notes
    end
  end
  scope \"/v1\" do
    controller :rates do
      get \"rates\", action: :show
    end
  end
  devise_for :users, controllers: { sessions: \"users/sessions\" }
  draw :api
  mount Fleet::Engine => \"/fleet\"
end
";
    let controller_paths = [
        "app/controllers/admin/rentals_controller.rb",
        "app/controllers/admin/shops_controller.rb",
        "app/controllers/admin/totals_controller.rb",
        "app/controllers/fleet/bikes_controller.rb",
        "app/controllers/home_controller.rb",
        "app/controllers/pages_controller.rb",
        "app/controllers/partners/notes_controller.rb",
        "app/controllers/partners/offers_controller.rb",
        "app/controllers/profiles_controller.rb",
        "app/controllers/rates_controller.rb",
        "app/controllers/rentals_controller.rb",
        "app/controllers/users/sessions_controller.rb",
        "config/routes/api.rb",
    ];
    let mut selected_paths = vec!["config/routes.rb", "app/controllers/notes_controller.rb"];
    selected_paths.extend(controller_paths);
    let api_code = "get \"rates\", to: \"rates#show\"\n";
    let read_result = read_selected(
        "performance",
        &[("config/routes.rb", route_code), ("config/routes/api.rb", api_code)],
        &selected_paths,
    );
    assert_eq!(list_references(&read_result, "config/routes.rb"), controller_paths);
    assert_eq!(
        list_routes(&read_result, "config/routes.rb"),
        [2, 3, 4, 5, 6, 8, 9, 12, 13, 14, 19, 22, 24]
    );
    assert_eq!(list_routes(&read_result, "config/routes/api.rb"), [1]);
    assert_eq!(
        list_references(&read_result, "config/routes/api.rb"),
        ["app/controllers/rates_controller.rb"]
    );
}

#[test]
fn reads_the_routes_of_other_frameworks() {
    let sinatra_class = "class RentalsApp < Sinatra::Base\n  get \"/rentals\" do\n    \"open\"\n  end\nend\n";
    let sinatra_script = "require \"sinatra\"\n\nget \"/rentals\" do\n  \"open\"\nend\n";
    let grape_code = "\
class RentalsApi < Grape::API
  namespace :shop do
    get :rentals do
      []
    end
  end
end
";
    let roda_code = "\
class FleetApp < Roda
  route do |r|
    r.on \"rentals\" do
      r.get \"open\" do
        []
      end
    end
  end
end
";
    let hanami_code = "\
module Fleet
  class Routes < Hanami::Routes
    get \"/rentals\", to: \"rentals.index\"
    slice :admin, at: \"/admin\" do
      get \"/shops\", to: \"shops.show\"
    end
  end
end
";
    let read_result = read_selected(
        "performance",
        &[
            ("apps/rentals_app.rb", sinatra_class),
            ("apps/script.rb", sinatra_script),
            ("apps/rentals_api.rb", grape_code),
            ("apps/fleet_app.rb", roda_code),
            ("config/routes.rb", hanami_code),
        ],
        &[
            "apps/rentals_app.rb",
            "apps/script.rb",
            "apps/rentals_api.rb",
            "apps/fleet_app.rb",
            "config/routes.rb",
            "app/actions/rentals/index.rb",
            "slices/admin/actions/shops/show.rb",
        ],
    );
    assert_eq!(list_routes(&read_result, "apps/rentals_app.rb"), [2]);
    assert_eq!(list_routes(&read_result, "apps/script.rb"), [3]);
    assert_eq!(list_routes(&read_result, "apps/rentals_api.rb"), [3]);
    assert_eq!(list_routes(&read_result, "apps/fleet_app.rb"), [3, 4]);
    assert_eq!(list_routes(&read_result, "config/routes.rb"), [3, 5]);
    assert_eq!(
        list_references(&read_result, "config/routes.rb"),
        ["app/actions/rentals/index.rb", "slices/admin/actions/shops/show.rb"]
    );
}

#[test]
fn lists_the_classes_that_handle_requests() {
    let read_result = read_files(
        "performance",
        &[
            (
                "app/controllers/rentals_controller.rb",
                "class RentalsController < ApplicationController\nend\n\nclass OffersController < ApplicationController\nend\n",
            ),
            (
                "app/controllers/users/sessions_controller.rb",
                "class Users::SessionsController < Devise::SessionsController\nend\n",
            ),
            (
                "app/channels/rentals_channel.rb",
                "class RentalsChannel < ApplicationCable::Channel\nend\n",
            ),
            (
                "app/actions/rentals/index.rb",
                "module Rentals\n  class Index < Fleet::Action\n  end\nend\n",
            ),
            (
                "app/action.rb",
                "module Fleet\n  class Action < Hanami::Action\n  end\nend\n",
            ),
            (
                "lib/request_timer.rb",
                "class RequestTimer\n  def initialize(app)\n  end\n\n  def call(env)\n  end\nend\n",
            ),
            (
                "app/services/close_rental.rb",
                "class CloseRental\n  def call(rental)\n  end\nend\n",
            ),
        ],
    );
    assert_eq!(
        list_routes(&read_result, "app/controllers/rentals_controller.rb"),
        [1, 4]
    );
    assert_eq!(
        list_routes(&read_result, "app/controllers/users/sessions_controller.rb"),
        [1]
    );
    assert_eq!(list_routes(&read_result, "app/channels/rentals_channel.rb"), [1]);
    assert_eq!(list_routes(&read_result, "app/actions/rentals/index.rb"), [2]);
    assert_eq!(list_routes(&read_result, "lib/request_timer.rb"), [1]);
    assert!(list_routes(&read_result, "app/services/close_rental.rb").is_empty());
}
