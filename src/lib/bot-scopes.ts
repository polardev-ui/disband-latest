import type { BotScope } from "./bot-auth";

export const BOT_SCOPE_LABELS: Record<BotScope, { label: string; description: string }> = {
  "messages.read": {
    label: "Read messages",
    description: "Receive message events and read messages and channels.",
  },
  "messages.write": {
    label: "Post messages",
    description: "Send and reply to messages.",
  },
  "messages.delete": {
    label: "Delete messages",
    description: "Delete messages the bot can see.",
  },
  "messages.react": {
    label: "Add reactions",
    description: "Add and remove reactions on messages.",
  },
  "members.read": {
    label: "Read members",
    description: "See the member list of spaces the bot has joined.",
  },
  "members.kick": {
    label: "Kick members",
    description: "Remove members from a space. Never the owner, moderators or other bots.",
  },
  "members.ban": {
    label: "Ban members",
    description: "Ban members from a space. Never the owner, moderators or other bots.",
  },
  "members.timeout": {
    label: "Time out members",
    description: "Stop a member chatting for up to 28 days.",
  },
  "channels.read": {
    label: "Read channels",
    description: "List channels and categories.",
  },
  "channels.manage": {
    label: "Manage channels",
    description: "Create, edit, reorder, and delete channels, categories, and their role permissions.",
  },
  "webhooks.manage": {
    label: "Manage webhooks",
    description: "Create, edit, and delete webhooks.",
  },
  "roles.manage": {
    label: "Manage roles",
    description: "Create, edit and delete roles, give and take members' roles, and set which roles see each channel. Only roles below its own.",
  },
  "servers.read": {
    label: "Read space info",
    description: "Read a space's name, description, icon, and member count.",
  },
  "servers.manage": {
    label: "Manage space settings",
    description: "Change a space's name and description, and whether it shows in Discover.",
  },
  "audit.read": {
    label: "Read audit log",
    description: "Read recent moderation and management actions in a space.",
  },
};

export const BOT_SCOPE_ORDER: BotScope[] = [
  "messages.read",
  "messages.write",
  "messages.delete",
  "messages.react",
  "members.read",
  "members.kick",
  "members.ban",
  "members.timeout",
  "channels.read",
  "channels.manage",
  "webhooks.manage",
  "roles.manage",
  "servers.read",
  "servers.manage",
  "audit.read",
];
