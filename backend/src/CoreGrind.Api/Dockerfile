FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY VERSION ./
COPY backend/Directory.Build.props backend/Directory.Packages.props backend/
COPY backend/NuGet.Config backend/
COPY backend/src/CoreGrind.Api/CoreGrind.Api.csproj backend/src/CoreGrind.Api/
COPY backend/src/CoreGrind.Core/CoreGrind.Core.csproj backend/src/CoreGrind.Core/
COPY backend/src/CoreGrind.Infrastructure/CoreGrind.Infrastructure.csproj backend/src/CoreGrind.Infrastructure/
RUN dotnet restore backend/src/CoreGrind.Api/CoreGrind.Api.csproj
COPY backend/ backend/
ARG COREGRIND_COMMIT_SHA
RUN dotnet publish backend/src/CoreGrind.Api/CoreGrind.Api.csproj -c Release -o /app/publish --no-restore \
    -p:SourceRevisionId="$COREGRIND_COMMIT_SHA"

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
WORKDIR /app
ENV ASPNETCORE_HTTP_PORTS=8080
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /var/coregrind/keys && chown app:app /var/coregrind/keys && chmod 700 /var/coregrind/keys
EXPOSE 8080
COPY --from=build /app/publish .
COPY LICENSE FIT-SDK-EXCEPTION.md THIRD-PARTY-NOTICES.md ./
USER app
ENTRYPOINT ["dotnet", "CoreGrind.Api.dll"]
