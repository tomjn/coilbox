import { type FramePlugin, framePlugin } from "@picoframe/frame";
// picoframe:imports-start
import accountPlugin from "./account";
import animationPlugin from "./animation";
import campaignPlugin from "./campaign";
import careerPlugin from "./career";
import conquestPlugin from "./conquest";
import contentPlugin from "./content";
import deepLinkPlugin from "./deeplink";
import downloadsPlugin from "./downloads";
import gameUpdatesPlugin from "./game-updates";
import generalPlugin from "./general";
import hubPlugin from "./hub";
import legoPlugin from "./lego";
import lobbyServersPlugin from "./lobby-servers";
import mapconvPlugin from "./mapconv";
import multiplayerPlugin from "./multiplayer";
import notifyPlugin from "./notify";
import onboardingPlugin from "./onboarding";
import operationsPlugin from "./operations";
import playPlugin from "./play";
import profilePlugin from "./profile";
import runlitePlugin from "./runlite";
import scenarioPlugin from "./scenario";
import skinsPlugin from "./skins";
import soundPlugin from "./sound";
import uberstressPlugin from "./uberstress";
import updaterPlugin from "./updater";
import workshopPlugin from "./workshop";
// picoframe:imports-end

/** The app's plugin list. `picoframe add <plugin>` edits this file. */
export const plugins: FramePlugin[] = [
  framePlugin,
  // picoframe:plugins-start
  downloadsPlugin,
  hubPlugin,
  uberstressPlugin,
  mapconvPlugin,
  animationPlugin,
  legoPlugin,
  workshopPlugin,
  contentPlugin,
  playPlugin,
  campaignPlugin,
  scenarioPlugin,
  operationsPlugin,
  conquestPlugin,
  runlitePlugin,
  careerPlugin,
  lobbyServersPlugin,
  accountPlugin,
  multiplayerPlugin,
  // picoframe:plugins-end
  deepLinkPlugin,
  generalPlugin,
  profilePlugin,
  skinsPlugin,
  updaterPlugin,
  gameUpdatesPlugin,
  notifyPlugin,
  soundPlugin,
  onboardingPlugin,
];
