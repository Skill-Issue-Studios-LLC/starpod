# Changelog

## Release (2027-01-02)

* starpod 4.2.0 (minor)

#### :rocket: Enhancement
* `starpod`
  * [#333](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/333) feat(starpod.dev): show owners who visits their site ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* Other
  * [#327](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/327) feat(starpod.dev): tell an owner whose feed can't be read for a day ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#374](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/374) feat(starpod.dev): a 14-day free trial when a first show goes live ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :bug: Bug Fix
* `starpod`
  * [#370](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/370) fix(starpod): keep odd links and chapter lists, and test with random text ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#352](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/352) fix(starpod): read HTML transcripts ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#376](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/376) fix(starpod): let a new site with a database install ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :house: Internal
* Other
  * [#384](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/384) ci: split Starpod Studio's tests into three jobs ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#373](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/373) chore(starpod.dev): move to Polar's API version 2027-01 ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#382](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/382) chore(starpod.dev): build customer sites with the latest release ([@github-actions[bot]](https://github.com/apps/github-actions))
  * [#380](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/380) chore: delete starter and repeated comments in config and scripts ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* `starpod`
  * [#378](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/378) chore(starpod): delete comments that repeat the components ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#379](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/379) chore(starpod): delete comments that repeat the lib code ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### Committers: 2
- GitHub Actions [Bot] ([@github-actions](https://github.com/apps/github-actions))
- Robbie Wagner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

## Release (2027-01-02)

* starpod 4.1.0 (minor)

#### :rocket: Enhancement
* Other
  * [#332](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/332) feat(starpod.dev): let an owner change their show's feed address ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#356](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/356) perf(starpod.dev): open a show's settings without waiting on a slow feed ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#357](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/357) perf(starpod.dev): bundle the sign-in and database libraries ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#358](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/358) perf(starpod.dev): parse a show's feed once for each read ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#329](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/329) feat(starpod.dev): let an owner send contact form messages to a webhook ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#312](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/312) fix(starpod.dev): share out what callers with no account may create ([@argyleink](https://github.com/argyleink))
  * [#321](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/321) feat(starpod.dev): count visits and measure page speed on starpod.studio ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#310](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/310) fix(starpod.dev): give publishing and picture uploads daily limits ([@argyleink](https://github.com/argyleink))
  * [#298](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/298) feat(starpod.dev): say who makes Starpod ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#222](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/222) feat(starpod.dev): let an owner delete a show ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#302](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/302) feat(starpod.dev): preview any show as a Starpod site, with no account ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#308](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/308) feat(starpod.dev): ask for a TXT record before connecting a custom domain ([@argyleink](https://github.com/argyleink))
  * [#313](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/313) fix(starpod.dev): send security headers with every page ([@argyleink](https://github.com/argyleink))
  * [#289](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/289) feat(starpod.dev): credit Starpod on hosted sites ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#296](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/296) feat(starpod.dev): answer a client that is not a browser in its own language ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#293](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/293) feat(starpod.dev): tell people and assistants that an assistant can build the site ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#292](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/292) feat(starpod.dev): let an AI assistant build a site and hand it over ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* `starpod`
  * [#288](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/288) feat(starpod): add an optional "Website by Starpod" credit ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#291](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/291) feat(starpod): make every episode citable to the moment ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :bug: Bug Fix
* Other
  * [#338](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/338) fix(starpod.dev): give up on a build that was deleted at Vercel ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#339](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/339) fix(starpod.dev): keep a domain and its records on the page while Vercel can't answer ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#344](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/344) fix(starpod.dev): answer an assistant in plain words when something on our side fails ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#360](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/360) fix(starpod.dev): scroll a focused setting clear of the bars ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#340](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/340) fix(starpod.dev): take a domain live with nobody's settings page open ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#341](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/341) fix(starpod.dev): say in the settings why Manage billing doesn't open ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#346](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/346) fix(starpod.dev): don't blame a visitor for everyone's lookups ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#348](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/348) fix(starpod.dev): say why a claim link may no longer work ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#371](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/371) fix(starpod.dev): keep a connected domain when the database's answer is lost ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#368](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/368) fix(starpod.dev): stop loading Speed Insights on show sites ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#342](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/342) fix(starpod.dev): don't say a show wasn't deleted when the answer was lost ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#369](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/369) fix(starpod.dev): underline links inside sentences ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#335](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/335) fix(starpod.dev): say which setting is missing when a deployment has no database ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#343](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/343) fix(starpod.dev): say that a show is offline in the list of shows ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#347](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/347) fix(starpod.dev): say when a sign-in link was used or has expired ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#337](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/337) fix(starpod.dev): give up on a new hosting project after 30 seconds ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#345](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/345) fix(starpod.dev): answer an MCP request that has no body ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#361](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/361) fix(starpod.dev): give About and Agents a working skip link ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#366](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/366) fix(starpod.dev): search feeds and logos for tags only as far as the last one ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#325](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/325) fix(starpod.dev): email contact form messages to the show's owner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#324](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/324) fix(starpod.dev): check feeds at five past the hour, not on it ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#322](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/322) fix(starpod.dev): turn on Web Analytics for shows that count visitors ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#305](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/305) fix(starpod.dev): make the landing page fit phones and tablets ([@argyleink](https://github.com/argyleink))
  * [#311](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/311) fix(starpod.dev): check a hosting project is the show's before using it, and reserve more addresses ([@argyleink](https://github.com/argyleink))
  * [#318](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/318) fix(starpod.dev): stop sending a build before its lock can be taken over ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#319](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/319) fix(starpod.dev): don't rebuild a site that was just rebuilt ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#316](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/316) fix(starpod.dev): renew the show's lock right before canceling a subscription ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#315](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/315) ci: update the customer site template after each release ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#294](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/294) fix(starpod.dev): keep focus and say what changed in the app ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#290](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/290) fix(starpod.dev): make the public pages usable by keyboard and screen reader ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* `starpod`
  * [#350](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/350) fix(starpod): build a show that has no artwork ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#349](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/349) fix(starpod): leave link addresses out of episode descriptions ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#354](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/354) fix(starpod): stop the build when the feed is cut off ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#364](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/364) fix(starpod): don't jump away when Tab opens the transcript ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#365](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/365) fix(starpod): show the chosen player home in forced colors ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#355](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/355) fix(starpod): say when astro.config.mjs has no site ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#351](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/351) fix(starpod): read transcript times that are written as text ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#362](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/362) fix(starpod): make the now-playing card readable, zoomed in and in light mode ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#363](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/363) fix(starpod): keep focused episodes out from under the toolbar when zoomed in ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#225](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/225) fix(starpod): read transcripts that name the speaker before the time ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#306](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/306) fix(starpod): keep only show notes' own markup from the feed ([@argyleink](https://github.com/argyleink))
  * [#295](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/295) fix(starpod): name controls by what they show, and keep the words readable ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :house: Internal
* Other
  * [#375](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/375) test(starpod.dev): await the domain check that fails lint on main ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#334](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/334) ci: retry browser packages on another mirror when the first is slow ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#367](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/367) feat(starpod.dev): make a pull request's preview work ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#330](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/330) test(starpod.dev): give the hosting tests the token they now need ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#326](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/326) test(starpod.dev): give the deletion test's user an email ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#323](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/323) test(starpod.dev): delete a show while payments and builds are under way ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#320](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/320) ci(starpod.dev): model-check how Studio's production builds overlap ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#317](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/317) test(starpod.dev): run domain requests against each other in any order ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#307](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/307) ci: pin actions to commits and command-line tools to versions ([@argyleink](https://github.com/argyleink))
  * [#297](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/297) test(starpod.dev): pay for two shows, and twice for one, in Polar's sandbox ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#304](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/304) feat(starpod.dev): record the feature tour again, with person pages and quotes ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#303](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/303) ci: check that every PR has a release label ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#287](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/287) feat(starpod.dev): show the new launch film ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#286](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/286) feat(demo-video): remake the launch film ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* `starpod`
  * [#372](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/372) chore: fail lint on a forgotten await ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### Committers: 2
- Adam Argyle ([@argyleink](https://github.com/argyleink))
- Robbie Wagner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

## Release (2026-12-29)

* starpod 4.0.0 (major)
* @starpod/turso 2.0.0 (major)

#### :boom: Breaking Change
* `starpod`
  * [#285](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/285) refactor(starpod): drop the old #open= episode links ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :rocket: Enhancement
* `starpod`
  * [#279](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/279) fix(starpod): say why a build or script failed and what to do ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#278](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/278) fix(starpod): say what went wrong when search or the contact form fails ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#185](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/185) feat(starpod): show a sponsor of the whole show in the sidebar and a page band ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#246](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/246) feat(starpod): open an episode with one click ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#259](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/259) perf(starpod): make the home page usable before its images load ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#254](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/254) perf(starpod): render transcripts about ten times faster ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#266](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/266) feat(starpod): drop the Watch, Balanced and Read buttons ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* Other
  * [#281](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/281) fix(starpod.dev): tell owners what went wrong and what to do ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#247](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/247) feat(starpod.dev): give a sponsor its own link on one episode ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#244](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/244) feat(starpod.dev): find a show by its name ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#237](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/237) feat(starpod.dev): build hosted sites with starpod 3.2.0 ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :bug: Bug Fix
* `starpod`
  * [#280](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/280) ci: lint the shared owners and request deadlines ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#243](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/243) fix(starpod): show the whole of a g or y in an episode card's title ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#261](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/261) fix(starpod): load the site's own files one way ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#256](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/256) fix(starpod): leave times of day in show notes alone ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#264](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/264) fix(starpod): keep a feed's text as it is written ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#255](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/255) fix(starpod): read odd but valid feeds ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#251](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/251) fix(starpod): say when an episode can't load, and play a lost video's audio ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#257](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/257) fix(starpod): credit each episode's own hosts, and find its own neighbors ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#250](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/250) fix(starpod): show the remembered Listen and Up next after a reload ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#249](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/249) fix(starpod): close the now-playing card when its link opens the episode ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#253](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/253) fix(starpod): lead to people's own pages from the home page, search and About ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#252](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/252) fix(starpod): keep a long turn's timestamp off its words on phones ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* Other
  * [#271](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/271) fix(starpod.dev): never keep two paid subscriptions for one show ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#260](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/260) fix(starpod.dev): change a build only from the state it was read in ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#245](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/245) fix(starpod.dev): show every settings section link ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#239](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/239) fix(starpod.dev): send people's bios and links to their site ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :house: Internal
* `starpod`
  * [#283](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/283) fix(starpod): check ATProto responses instead of casting them ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#262](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/262) refactor(starpod): one record for an episode's page and markdown ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#269](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/269) refactor(starpod): keep one Load for each source ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#268](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/268) refactor(starpod.dev): read feeds with starpod's reader ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#258](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/258) refactor(starpod): remove unused code ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* Other
  * [#277](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/277) test(starpod.dev): check billing's rules against made-up histories ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#282](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/282) test(starpod): give the old-address test the time its page changes take ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#276](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/276) ci: split the e2e suite across machines ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#275](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/275) feat(starpod.dev): move email to starpod.studio ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#274](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/274) feat(starpod.dev): serve Starpod Studio from starpod.studio ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#270](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/270) test(starpod): settle the three flakiest tests ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#267](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/267) test(starpod.dev): run the platform in random order ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#263](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/263) test: give each checkout its own browser-test server ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#265](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/265) test(starpod): play the player in random order ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#272](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/272) chore: ask for CodeRabbit reviews by hand ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### Committers: 1
- Robbie Wagner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

## Release (2026-12-28)

* starpod 3.2.0 (minor)
* @starpod/turso 1.0.1 (patch)

#### :rocket: Enhancement
* `starpod`
  * [#232](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/232) feat(starpod): chapters ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#203](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/203) feat(starpod): link the feed's funding page beside the follow links ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#231](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/231) feat(starpod): set titles in Afacad and tighten the type scale ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#206](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/206) feat(starpod): links to a moment, a clip or a quote ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#209](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/209) feat(starpod): a page for every guest and host ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#196](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/196) perf(starpod): lighter pages and link hovers ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#181](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/181) perf(starpod): load the search palette's people from a static file ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#201](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/201) feat(starpod): search what was said in every episode ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#195](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/195) perf(starpod): make episode number pages redirects to the slug ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#183](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/183) feat(starpod): markdown transcripts for bonus episodes, by slug ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* Other
  * [#228](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/228) feat(starpod.dev): an Update from feed button ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#187](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/187) perf(starpod.dev): index the deployment and show lookups ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#197](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/197) perf(starpod.dev): keep the public suffix list out of the settings page ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#173](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/173) feat(starpod.dev): launch readiness: free preview, legal drafts, FAQ data ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :bug: Bug Fix
* `starpod`
  * [#235](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/235) fix(starpod): center icons and host faces with their labels ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#236](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/236) fix(starpod): draw the about page's platform logos like the sidebar's ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#234](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/234) fix(starpod): keep the search field on screen when search opens on a phone ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#233](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/233) fix(starpod): open the player's menu over its button in Safari ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#230](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/230) fix(starpod): offer to share words selected before the page has started ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#221](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/221) fix(starpod): keep an episode's section links under the tab bar ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#207](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/207) fix(starpod): retry artwork that fails to load, and name what still fails ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#208](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/208) perf(starpod): answer 404s without reading the feed ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#213](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/213) fix(starpod): keep clicks and pauses that a slow device loses ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#192](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/192) fix(starpod): read guids, videos and people from the parsed feed ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#220](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/220) fix(starpod): give every episode a link of its own ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#189](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/189) fix(starpod): leave episodes without an itunes:episode unnumbered ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#175](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/175) fix(starpod): phone toolbar, chip fades and touch targets ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* Other
  * [#191](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/191) fix(starpod.dev): back off rebuilds that keep failing, and email the owner once ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#190](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/190) fix(starpod.dev): log and retry billing events Polar can't confirm, and answer in time ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#224](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/224) fix(starpod.dev): accept a feed with two show covers, or one with no address ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* `starpod`, `@starpod/turso`
  * [#202](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/202) fix(turso): fail the build when the configured database can't be read ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :memo: Documentation
* `starpod`
  * [#198](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/198) docs(starpod): show how to keep links from an old podcast host ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* Other
  * [#179](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/179) feat(starpod.dev): Starpod vs PodView and Podpage guides, and an RSS feed how-to ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :house: Internal
* `starpod`
  * [#226](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/226) Remove custom pages from the config ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#186](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/186) feat(starpod): add pages from the config ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#210](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/210) refactor(starpod): replace three timers with the events they waited for ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* Other
  * [#162](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/162) Add the product demo video ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### Committers: 1
- Robbie Wagner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

## Release (2026-12-23)

* starpod 3.1.0 (minor)

#### :rocket: Enhancement
* Other
  * [#180](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/180) perf(starpod.dev): load SDKs on first use to cut cold starts ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#174](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/174) perf(starpod.dev): cut landing-page weight ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#167](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/167) feat(starpod.dev): discovery files, structured data and guides ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#164](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/164) feat(starpod.dev): claim links to hand a trial show to its hosts ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* `starpod`
  * [#178](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/178) feat(starpod): serve /llms-full.txt with every episode's show notes ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#176](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/176) perf(starpod): load art at its shown size and prefetch on hover ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#161](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/161) Motion that keeps its speed, and UX fixes from flow testing ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :bug: Bug Fix
* `starpod`
  * [#172](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/172) fix(starpod): titles, descriptions, linked structured data and sitemap dates ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#170](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/170) fix(starpod): deliver long contact messages and cap field lengths ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#166](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/166) fix(starpod): valid structured data and VideoObject for episodes ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#160](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/160) Use American spellings throughout ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* Other
  * [#171](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/171) fix(starpod.dev): settle lost preview submissions, legacy checkouts and the limits flake ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#165](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/165) feat(starpod.dev): cap trial shows and preview builds ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :memo: Documentation
* [#163](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/163) Record the Starpod 3.0 plan and its decisions ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :house: Internal
* `starpod`
  * [#184](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/184) docs(starpod): fix file paths in DESIGN.md ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* Other
  * [#182](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/182) test(e2e): deflake the closing card's layer check ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#177](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/177) ci: run starpod.dev's unit and e2e tests ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#169](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/169) ci: preview whiskey.fm with a pull request's packages ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#159](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/159) Landing page: self-service sign-up, Skill Issue Studios footer, clearer FAQs ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#155](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/155) starpod.dev 4/4: staging suite and CI workflow ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#154](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/154) starpod.dev 3/4: onboarding, settings, publish and domains ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#153](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/153) starpod.dev 2/4: landing page and sign-in ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#152](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/152) starpod.dev 1/4: platform core (shows, services, site generation) ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### Committers: 1
- Robbie Wagner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

## Release (2026-12-13)

* starpod 3.0.0 (major)
* @starpod/turso 1.0.0 (major)

#### :boom: Breaking Change
* `starpod`
  * [#149](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/149) Scaffold sites in the Starpod 3.0 shape, with @starpod/turso for the database ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#147](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/147) Let a host's photo be a URL, a .webp file, or left out ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#146](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/146) feat(starpod)!: take one config object in starpod() ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#141](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/141) Sponsor logos: square SVG or PNG, as a file or a URL ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* `starpod`, `@starpod/turso`
  * [#148](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/148) feat(cast)!: cast sources, castFile() and the @starpod/turso package ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :rocket: Enhancement
* `starpod`
  * [#145](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/145) Add a head option for extra tags in every page's <head> ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#144](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/144) Parse feeds with fast-xml-parser 5, without rss-to-json ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#140](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/140) Read guests and sponsors from a cast file, and give unnamed episodes the show's hosts ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :memo: Documentation
* `starpod`, `@starpod/turso`
  * [#150](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/150) Add a README guide for upgrading from Starpod 2.x to 3.0 ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :house: Internal
* [#143](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/143) Update release-plan setup to the current template ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### Committers: 1
- Robbie Wagner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

## Release (2026-12-11)

* starpod 2.1.0 (minor)

#### :rocket: Enhancement
* `starpod`
  * [#138](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/138) feat(search): show-notes search with Pagefind, word-start matching ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#137](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/137) Let an episode link a sponsor through its own URL ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :bug: Bug Fix
* `starpod`
  * [#135](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/135) Fix /sitemap-index.xml 404 on Vercel ([@argyleink](https://github.com/argyleink))

#### :house: Internal
* `starpod`
  * [#139](https://github.com/Skill-Issue-Studios-LLC/starpod/pull/139) Point links at the repo's new home ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### Committers: 2
- Adam Argyle ([@argyleink](https://github.com/argyleink))
- Robbie Wagner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

## Release (2026-12-07)

* starpod 2.0.1 (patch)

#### :bug: Bug Fix
* `starpod`
  * [#133](https://github.com/shipshapecode/starpod/pull/133) Let Vercel serve the widths Starpod's images ask for ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### Committers: 1
- Robbie Wagner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

## Release (2026-12-06)

* starpod 2.0.0 (major)

#### :boom: Breaking Change
* `starpod`
  * [#126](https://github.com/shipshapecode/starpod/pull/126) Deploy Starpod anywhere: Node by default, Vercel extras only under its adapter ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#131](https://github.com/shipshapecode/starpod/pull/131) Upgrade to Astro 7 to close the AVIF and Host header advisories ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#110](https://github.com/shipshapecode/starpod/pull/110) Video-first media redesign ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :rocket: Enhancement
* `starpod`
  * [#122](https://github.com/shipshapecode/starpod/pull/122) Download a build's feed transcripts eight at a time, ahead of the pages ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#103](https://github.com/shipshapecode/starpod/pull/103) Move the rail's script to rail.ts and hydrate the search palette when idle ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#96](https://github.com/shipshapecode/starpod/pull/96) Sample the video glow's colour only while playing, and write it as oklch() ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#104](https://github.com/shipshapecode/starpod/pull/104) Identify people and episodes the same way on every page ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#107](https://github.com/shipshapecode/starpod/pull/107) Drop the always-true data-world="stage" scope from the stage styles ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#111](https://github.com/shipshapecode/starpod/pull/111) Give the feed fetch a deadline again ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#72](https://github.com/shipshapecode/starpod/pull/72) Read episode video and timed transcript lines from the feed ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :bug: Bug Fix
* `starpod`
  * [#132](https://github.com/shipshapecode/starpod/pull/132) End a section link's glide when its re-aimed scroll has nowhere to go ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#129](https://github.com/shipshapecode/starpod/pull/129) Hand Astro only remote artwork it can load ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#128](https://github.com/shipshapecode/starpod/pull/128) Test the phone card paused, and fill its More episodes when it opens ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#127](https://github.com/shipshapecode/starpod/pull/127) Read the item shapes real feeds send instead of failing the build ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#114](https://github.com/shipshapecode/starpod/pull/114) Keep scroll-revealed headings out of scroll anchoring, so WebKit lands section links under the bar ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#118](https://github.com/shipshapecode/starpod/pull/118) Keep the card closed when the dock's pause or play is tapped ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#100](https://github.com/shipshapecode/starpod/pull/100) Keep the engine's place through a source change, and retry a failed shelf once per opening ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#99](https://github.com/shipshapecode/starpod/pull/99) Open the now-playing card at its top ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### :house: Internal
* Other
  * [#130](https://github.com/shipshapecode/starpod/pull/130) Run the e2e suite on a fixture site with its own feed, media and database ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#119](https://github.com/shipshapecode/starpod/pull/119) Give the picture's flights time to land on CI's WebKit ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#117](https://github.com/shipshapecode/starpod/pull/117) Serve a short local MP3 to the audio Up next test ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#113](https://github.com/shipshapecode/starpod/pull/113) Wait for the palette's own load in its test, not for network idle ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
* `starpod`
  * [#116](https://github.com/shipshapecode/starpod/pull/116) Rename the MarkdownTranscript island to InteractiveTranscript ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#115](https://github.com/shipshapecode/starpod/pull/115) Open the palette from the card without waiting a frame, and fix the WebKit palette flakes ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
  * [#112](https://github.com/shipshapecode/starpod/pull/112) Keep the Impeccable tool's working files out of the repo ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### Committers: 1
- Robbie Wagner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

## Release (2026-09-02)

* starpod 1.1.0 (minor)

#### :rocket: Enhancement
* `starpod`
  * [#66](https://github.com/shipshapecode/starpod/pull/66) Generalize Breadcrumbs and drop legacy favicon tags ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### Committers: 1
- Robbie Wagner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

## Release (2026-08-30)

* starpod 1.0.1 (patch)

#### :bug: Bug Fix
* `starpod`
  * [#64](https://github.com/shipshapecode/starpod/pull/64) Emit site.standard.publication link tag from the package Layout ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### Committers: 1
- Robbie Wagner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

## Release (2026-08-29)

* starpod 1.0.0 (major)

#### :boom: Breaking Change
* `starpod`
  * [#60](https://github.com/shipshapecode/starpod/pull/60) Convert Starpod into an installable Astro integration ([@RobbieTheWagner](https://github.com/RobbieTheWagner))

#### Committers: 1
- Robbie Wagner ([@RobbieTheWagner](https://github.com/RobbieTheWagner))
