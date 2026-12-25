# Clinic scheduling guide

One ASP.NET Core app serves the API and the pages of the staff. The same app runs the jobs in containers of their own.
A kiosk is a small app of its own, with no database.

## Commands

- `dotnet test` runs the tests.
- `dotnet run --project src/ClinicScheduling.Api` starts the app. With `Role=worker` it also runs the jobs.

## Entry points

`Program.cs` registers every service. `Controllers` and `Endpoints` hold the API, and `Pages` holds the pages. Six
containers serve requests with two processors each. Two more have the worker role. `Startup/JobServers.cs` gives each
queue workers of its own, and an error in the log pages the team.

## Size

The group runs 40 clinics with 900 practitioners, 600,000 patients, 4,000,000 appointments and as many invoices and
visit notes. Each table grows every day. A clinic sends up to 3,000 reminders at once.

## Vocabulary

- A practitioner sees patients in the rooms of one clinic.
- A day sheet lists what happens on one day. A board shows who waits now.
- A cover is what an insurer pays for a visit.

## Rules

- Queries that more than one class needs are in `src/ClinicScheduling.Domain`.
- Work that nobody waits for runs in a job of `src/ClinicScheduling.Api/Jobs`.
