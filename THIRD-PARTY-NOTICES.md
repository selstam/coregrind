# Third-party notices

CoreGrind is licensed under the [GNU AGPL, version 3](LICENSE). The components below keep their own licenses. The npm lockfile and `backend/Directory.Packages.props` list the exact versions.

The Strava destination icon (`frontend/src/assets/brand/strava-icon.png`) is an unmodified site icon published by Strava. CoreGrind uses it to identify Strava in integration rows. The artwork and marks belong to Strava. [Source asset](https://d3nn82uaxijpm6.cloudfront.net/icon-strava-chrome-192.png?v=dLlWydWlG8) · [Strava API brand guidelines](https://developers.strava.com/guidelines/)

CoreGrind uses the unmodified ASP.NET Core SignalR JavaScript client through the npm package @microsoft/signalr 10.0.11. The package is pinned by the npm lockfile and is maintained by the .NET Foundation and contributors under MIT. [Bundled license](frontend/public/third-party/signalr/LICENSE.txt) · [Upstream copyright notice](https://github.com/dotnet/aspnetcore/blob/v10.0.11/LICENSE.txt)

The Performance charts use the unmodified Apache ECharts 6.1.0 library, copyright The Apache Software Foundation, under Apache-2.0. ECharts includes ZRender 6.1.0, copyright Baidu Inc., under BSD-3-Clause, and tslib 2.3.0, copyright Microsoft Corporation, under 0BSD. The npm lockfile pins all three. Only the chart types and components CoreGrind uses are bundled. [ECharts license](frontend/public/third-party/echarts/LICENSE.txt) · [ECharts notice](frontend/public/third-party/echarts/NOTICE.txt) · [ZRender license](frontend/public/third-party/echarts/zrender-LICENSE.txt) · [tslib license](frontend/public/third-party/echarts/tslib-LICENSE.txt)

The web app's interface icons come from the unmodified Lucide library through the npm package lucide-react 1.96.0, copyright Lucide Icons and Contributors, under ISC. Its icons derived from Feather are copyright Cole Bemis, under MIT. The npm lockfile pins the package, and only the icons CoreGrind uses are bundled. [Bundled license](frontend/public/third-party/lucide/LICENSE.txt) · [Upstream license](https://github.com/lucide-icons/lucide/blob/main/LICENSE)

The sign-in page uses the GitHub mark from Primer Octicons, copyright GitHub Inc., under MIT. The inline SVG preserves the original path and scales it to 20 px. [Pinned source](https://github.com/primer/octicons/blob/3373ca66d742139a82ba6cac8e25bde287b79c15/icons/mark-github-16.svg) · [Bundled license](frontend/public/third-party/octicons/LICENSE.txt) · [GitHub brand guidelines](https://brand.github.com/foundations/logo)

The API uses the unmodified MailKit and MimeKit.Core 5.0.0 NuGet libraries for SMTP and message construction. Both are maintained by the .NET Foundation and contributors under MIT. [MailKit license](backend/src/CoreGrind.Api/ThirdParty/MailKit-LICENSE.txt) · [MimeKit license](backend/src/CoreGrind.Api/ThirdParty/MimeKit-LICENSE.txt)

The web app also bundles React, React DOM, Scheduler, React Router, TanStack Query and Zustand, all under MIT. [Bundled licenses](frontend/public/third-party/npm/LICENSES.txt)

The API reads and writes FIT files with the unmodified Garmin FIT C# SDK, copyright Garmin International, Inc., from the NuGet package Garmin.FIT.Sdk. It is not covered by the AGPL, and CoreGrind's license has an [additional permission](FIT-SDK-EXCEPTION.md) for combining the two. The SDK's own terms are the [FIT Protocol License Agreement](https://github.com/garmin/fit-csharp-sdk/blob/main/LICENSE.txt).

The API also uses these unmodified NuGet packages: ASP.NET Core and Entity Framework Core (MIT, .NET Foundation and contributors), Microsoft.OpenApi (MIT, Microsoft Corporation), Npgsql and its Entity Framework Core provider (PostgreSQL License, the Npgsql Development Team), and BouncyCastle.Cryptography through MimeKit (MIT, the Legion of the Bouncy Castle Inc.).

The container images are built on the official .NET ASP.NET Core and nginx images, whose contents keep their own licenses.

Strava, Zwift, Garmin, Google Calendar, Outlook, Apple and other product names and logos belong to their owners. CoreGrind uses them only to identify the services and formats it works with.
