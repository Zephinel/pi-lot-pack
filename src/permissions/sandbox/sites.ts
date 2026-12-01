/**
 * Sites for the sandbox (scope table 8.5). The full recommended list is GitLab Duo's, as its public page had it when
 * taken (https://docs.gitlab.com/user/duo_agent_platform/environment_sandbox/, "Turn on allowed domains");
 * it does not follow the page: taking a new copy is a change of its own. The groups a project's files suggest are
 * taken from that list. Data only.
 */
import { table } from "../evaluate/table.ts";

/** GitLab Duo's recommended list, 169 entries. */
export const RECOMMENDED_SITES: readonly string[] = [
  "github.com", "www.github.com", "api.github.com", "npm.pkg.github.com", "raw.githubusercontent.com",
  "pkg-npm.githubusercontent.com", "objects.githubusercontent.com", "codeload.github.com",
  "avatars.githubusercontent.com", "camo.githubusercontent.com", "gist.github.com", "gitlab.com", "www.gitlab.com",
  "registry.gitlab.com", "bitbucket.org", "www.bitbucket.org", "api.bitbucket.org", "registry-1.docker.io",
  "auth.docker.io", "index.docker.io", "hub.docker.com", "www.docker.com", "production.cloudflare.docker.com",
  "download.docker.com", "gcr.io", "*.gcr.io", "ghcr.io", "mcr.microsoft.com", "*.data.mcr.microsoft.com",
  "public.ecr.aws", "cloud.google.com", "accounts.google.com", "gcloud.google.com", "storage.googleapis.com",
  "compute.googleapis.com", "container.googleapis.com", "artifactregistry.googleapis.com",
  "cloudresourcemanager.googleapis.com", "oauth2.googleapis.com", "www.googleapis.com", "login.microsoftonline.com",
  "packages.microsoft.com", "dotnet.microsoft.com", "dot.net", "dev.azure.com", "s3.amazonaws.com",
  "*.s3.amazonaws.com", "*.codeartifact.amazonaws.com", "*.s3.api.aws", "*.codeartifact.api.aws",
  "download.oracle.com", "yum.oracle.com", "registry.npmjs.org", "www.npmjs.com", "www.npmjs.org", "npmjs.com",
  "npmjs.org", "yarnpkg.com", "registry.yarnpkg.com", "pypi.org", "www.pypi.org", "files.pythonhosted.org",
  "pythonhosted.org", "test.pypi.org", "pypi.python.org", "pypa.io", "www.pypa.io", "rubygems.org", "www.rubygems.org",
  "api.rubygems.org", "index.rubygems.org", "ruby-lang.org", "www.ruby-lang.org", "rubyonrails.org",
  "www.rubyonrails.org", "rvm.io", "get.rvm.io", "crates.io", "www.crates.io", "index.crates.io", "static.crates.io",
  "rustup.rs", "static.rust-lang.org", "www.rust-lang.org", "proxy.golang.org", "sum.golang.org", "index.golang.org",
  "golang.org", "www.golang.org", "goproxy.io", "pkg.go.dev", "maven.org", "repo.maven.org", "central.maven.org",
  "repo1.maven.org", "jcenter.bintray.com", "gradle.org", "www.gradle.org", "services.gradle.org",
  "plugins.gradle.org", "kotlin.org", "www.kotlin.org", "spring.io", "repo.spring.io", "packagist.org",
  "www.packagist.org", "repo.packagist.org", "nuget.org", "www.nuget.org", "api.nuget.org", "pub.dev", "api.pub.dev",
  "hex.pm", "www.hex.pm", "cpan.org", "www.cpan.org", "metacpan.org", "www.metacpan.org", "api.metacpan.org",
  "cocoapods.org", "www.cocoapods.org", "cdn.cocoapods.org", "haskell.org", "www.haskell.org", "hackage.haskell.org",
  "swift.org", "www.swift.org", "archive.ubuntu.com", "security.ubuntu.com", "ubuntu.com", "www.ubuntu.com",
  "*.ubuntu.com", "ppa.launchpad.net", "launchpad.net", "www.launchpad.net", "dl.k8s.io", "pkgs.k8s.io", "k8s.io",
  "www.k8s.io", "releases.hashicorp.com", "apt.releases.hashicorp.com", "rpm.releases.hashicorp.com",
  "archive.releases.hashicorp.com", "hashicorp.com", "www.hashicorp.com", "repo.anaconda.com", "conda.anaconda.org",
  "anaconda.org", "www.anaconda.com", "anaconda.com", "continuum.io", "apache.org", "www.apache.org",
  "archive.apache.org", "downloads.apache.org", "eclipse.org", "www.eclipse.org", "download.eclipse.org", "nodejs.org",
  "www.nodejs.org", "sourceforge.net", "*.sourceforge.net", "packagecloud.io", "*.packagecloud.io", "json-schema.org",
  "www.json-schema.org", "json.schemastore.org", "www.schemastore.org", "*.modelcontextprotocol.io",
];

/** The groups of sites a project's files suggest (scope table 8.5), each found by a file in the project's root: a name, or an ending. */
export const SITE_GROUPS: Readonly<Record<string, { files: readonly string[]; sites: readonly string[] }>> = table({
  go: { files: ["go.mod"], sites: ["proxy.golang.org", "sum.golang.org", "index.golang.org", "golang.org", "www.golang.org", "goproxy.io", "pkg.go.dev"] },
  java: { files: ["pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts"], sites: ["maven.org", "repo.maven.org", "central.maven.org", "repo1.maven.org", "jcenter.bintray.com", "gradle.org", "www.gradle.org", "services.gradle.org", "plugins.gradle.org", "kotlin.org", "www.kotlin.org", "spring.io", "repo.spring.io"] },
  ruby: { files: ["Gemfile"], sites: ["www.rubygems.org", "api.rubygems.org", "index.rubygems.org", "ruby-lang.org", "www.ruby-lang.org", "rubyonrails.org", "www.rubyonrails.org", "rvm.io", "get.rvm.io"] },
  php: { files: ["composer.json"], sites: ["packagist.org", "www.packagist.org", "repo.packagist.org"] },
  dart: { files: ["pubspec.yaml"], sites: ["pub.dev", "api.pub.dev"] },
  elixir: { files: ["mix.exs"], sites: ["hex.pm", "www.hex.pm"] },
  dotnet: { files: [".csproj", ".sln", "global.json"], sites: ["nuget.org", "www.nuget.org", "api.nuget.org", "dotnet.microsoft.com", "dot.net"] },
  cocoapods: { files: ["Podfile"], sites: ["cocoapods.org", "www.cocoapods.org", "cdn.cocoapods.org"] },
  docker: { files: ["Dockerfile", "compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"], sites: ["registry-1.docker.io", "auth.docker.io", "index.docker.io", "hub.docker.com", "www.docker.com", "production.cloudflare.docker.com", "download.docker.com", "gcr.io", "*.gcr.io", "ghcr.io", "mcr.microsoft.com", "*.data.mcr.microsoft.com", "public.ecr.aws"] },
  conda: { files: ["environment.yml", "environment.yaml"], sites: ["repo.anaconda.com", "conda.anaconda.org", "anaconda.org", "www.anaconda.com", "anaconda.com", "continuum.io"] },
});

/** Caches the guide offers to make writable, where they exist (16.1 ②): what package managers keep downloads in. */
export const CACHES: readonly string[] = [
  "~/.npm", "~/Library/Caches/pip", "~/.cache/pip", "~/Library/Caches/Yarn", "~/Library/pnpm/store", "~/.bun/install/cache",
  "~/.cargo/registry", "~/.cargo/git", "~/go/pkg/mod", "~/Library/Caches/go-build", "~/.gradle/caches", "~/.m2/repository", "~/.cache/uv",
];

/** The groups a project's root suggests, from the names of the files in it. */
export const groupsFor = (names: readonly string[]): string[] => Object.entries(SITE_GROUPS)
  .filter(([, group]) => group.files.some((file) => (file.startsWith(".") ? names.some((name) => name.endsWith(file)) : names.includes(file))))
  .map(([name]) => name);
