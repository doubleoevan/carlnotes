# clinic-scheduling

The scheduling service of a group of clinics: appointments and their rooms, the day sheet of a practitioner, the
waiting room boards, reminders to patients, visit notes with their summaries and the invoice export of finance. The
service runs on ASP.NET Core with one PostgreSQL database.

```bash
dotnet restore
dotnet run --project src/ClinicScheduling.Api
Role=worker dotnet run --project src/ClinicScheduling.Api
dotnet test
```

`src/ClinicScheduling.Domain` holds the entities, the database context and the queries that more than one class needs.
`src/ClinicScheduling.Api` holds the controllers, the pages, the jobs and what they share. `src/ClinicScheduling.Kiosk`
runs on the screen beside a practitioner's door and asks the service how many patients wait.
`tests/ClinicScheduling.Tests` holds the unit tests. The team that runs the database owns its tables in the
`clinic-database` repository.
