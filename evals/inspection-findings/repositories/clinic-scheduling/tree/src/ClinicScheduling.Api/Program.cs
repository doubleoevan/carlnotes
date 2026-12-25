using ClinicScheduling.Api.Endpoints;
using ClinicScheduling.Api.Services;
using ClinicScheduling.Api.Startup;
using Hangfire;
using Hangfire.PostgreSql;
using Microsoft.AspNetCore.Authentication.Cookies;

var builder = WebApplication.CreateBuilder(args);
var clinicConnection = builder.Configuration.GetConnectionString("Clinic");

builder.Services.AddDbContext<ClinicDbContext>(options => options
    .UseNpgsql(clinicConnection)
    .UseLazyLoadingProxies());
builder.Services.AddHangfire(jobs => jobs
    .UsePostgreSqlStorage(storage => storage.UseNpgsqlConnection(clinicConnection)));
builder.Services.AddHttpClients();
builder.Services.AddChatClient(builder.Configuration);

builder.Services.AddScoped<AppointmentQueries>();
builder.Services.AddScoped<CalendarFeeds>();
builder.Services.AddScoped<DaySheet>();
builder.Services.AddScoped<LetterPrinter>();
builder.Services.AddScoped<ModelAllowance>();
builder.Services.AddScoped<PatientSearch>();
builder.Services.AddScoped<ReminderSender>();
builder.Services.AddScoped<VisitSummaries>();
builder.Services.AddScoped<WaitingRoom>();
builder.Services.AddSingleton<HolidayCalendar>();

builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie();
builder.Services.AddAuthorization();
builder.Services.AddControllers();
builder.Services.AddRazorPages(pages => pages.Conventions.AuthorizeFolder("/"));

if (builder.Configuration["Role"] == "worker")
{
    builder.Services.AddJobServers();
}

var app = builder.Build();
app.LoadHolidays();
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();
app.MapRazorPages();
app.MapBoards();
app.Run();
