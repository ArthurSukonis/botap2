require("dotenv").config();
const {
  Client,
  GatewayIntentBits,
  Partials,
  PermissionsBitField,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  REST,
  Routes,
  SlashCommandBuilder,
} = require("discord.js");
const fs = require("fs");

// =====================
// CONFIG
// =====================
const CARGO_ADMIN = process.env.CARGO_ADMIN || "1460396567499378710";
const CARGO_AVISO = "1460396841387560980"; // cargo marcado no /mensagem
const CHAVE_PIX = process.env.CHAVE_PIX || "draxxxstorerecebimentos@gmail.com";

const MAX_TICKETS_USER = 5;
const MAX_TICKETS_GUILD = 100;

const PAINEIS_FILE = "./paineis.json";
const TICKET_PREFIX = "ticket-";

// =====================
// CLIENT
// =====================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Channel],
});

// =====================
// STORAGE
// =====================
function safeReadJson(path, fallback) {
  try {
    if (!fs.existsSync(path)) fs.writeFileSync(path, JSON.stringify(fallback, null, 2));
    return JSON.parse(fs.readFileSync(path, "utf8"));
  } catch {
    fs.writeFileSync(path, JSON.stringify(fallback, null, 2));
    return fallback;
  }
}
function safeWriteJson(path, obj) {
  fs.writeFileSync(path, JSON.stringify(obj, null, 2));
}

let paineis = safeReadJson(PAINEIS_FILE, {}); // { painelId: {...} }

// =====================
// UTILS
// =====================
function isAdmin(member) {
  if (!member) return false;
  return (
    member.permissions.has(PermissionsBitField.Flags.Administrator) ||
    member.roles?.cache?.has(CARGO_ADMIN)
  );
}

function parseColor(cor) {
  if (!cor || typeof cor !== "string") return 0x2f3136;
  if (cor.startsWith("#")) return parseInt(cor.slice(1), 16);
  return 0x2f3136;
}

function log(guild, embed) {
  const canal = guild.channels.cache.get(process.env.CANAL_LOGS);
  if (canal) canal.send({ embeds: [embed] }).catch(() => {});
}

function countGuildTickets(guild) {
  return guild.channels.cache.filter((c) => c.name?.startsWith(TICKET_PREFIX)).size;
}

function countUserTickets(guild, userId) {
  return guild.channels.cache.filter((c) => {
    if (!c.name?.startsWith(TICKET_PREFIX)) return false;
    const ow = c.permissionOverwrites?.cache?.get(userId);
    return !!ow;
  }).size;
}

function isTicketChannel(channel) {
  return channel?.type === ChannelType.GuildText && channel?.name?.startsWith(TICKET_PREFIX);
}

function updatePanelPersist(painelId, patch) {
  paineis[painelId] = { ...(paineis[painelId] || {}), ...patch };
  safeWriteJson(PAINEIS_FILE, paineis);
}

async function updatePanelMessage(guild, painelId) {
  const painel = paineis[painelId];
  if (!painel?.channelId || !painel?.messageId) return;

  const ch = guild.channels.cache.get(painel.channelId);
  if (!ch) return;

  const msg = await ch.messages.fetch(painel.messageId).catch(() => null);
  if (!msg) return;

  const fila = painel.fila || [];
  const slots = painel.slots || 2;

  const embed = new EmbedBuilder()
    .setTitle(painel.titulo || "Painel")
    .setDescription(
      `${painel.descricao || ""}\n\n` +
      `💰 **Valor:** ${painel.valor || "-"}\n` +
      `💸 **Taxa:** ${painel.taxa || "-"}\n` +
      `👥 **Fila:** ${fila.length}/${slots}\n\n` +
      (fila.length
        ? `📌 **Na fila:** ${fila.map((id) => `<@${id}>`).join(", ")}`
        : `📌 **Na fila:** (vazia)`)
    )
    .setColor(parseColor(painel.cor))
    .setFooter({ text: painel.rodape || "Sistema de Tickets" });

  if (painel.banner) embed.setImage(painel.banner);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`fila_${painelId}`)
      .setLabel("🕒 Entrar na fila")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`sairfila_${painelId}`)
      .setLabel("🚪 Sair da fila")
      .setStyle(ButtonStyle.Secondary)
  );

  await msg.edit({ embeds: [embed], components: [row] }).catch(() => {});
}

// =====================
// TICKET CREATION
// =====================
async function criarTicketDoPainel(guild, painelId, userIds) {
  const painel = paineis[painelId];
  if (!painel) return { ok: false, error: "Painel não encontrado." };

  if (countGuildTickets(guild) >= MAX_TICKETS_GUILD) {
    return { ok: false, error: "Limite de tickets do servidor atingido." };
  }

  for (const uid of userIds) {
    if (countUserTickets(guild, uid) >= MAX_TICKETS_USER) {
      return { ok: false, error: `Usuário <@${uid}> atingiu o limite de tickets.` };
    }
  }

  const categoria = guild.channels.cache.get(process.env.CATEGORIA_TICKET);
  const baseName = `${painel.titulo || "ticket"}-${Date.now()}`.toLowerCase();
  const safeName = `${TICKET_PREFIX}${baseName}`.replace(/[^a-z0-9\-]/gi, "-").slice(0, 90);

  const permissionOverwrites = [
    { id: guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
    {
      id: CARGO_ADMIN,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
      ],
    },
  ];

  for (const uid of userIds) {
    permissionOverwrites.push({
      id: uid,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
      ],
    });
  }

  const channel = await guild.channels.create({
    name: safeName,
    type: ChannelType.GuildText,
    parent: categoria || undefined,
    topic: `painel:${painelId}`,
    permissionOverwrites,
  });

  const embed = new EmbedBuilder()
    .setTitle("🎫 Ticket Aberto")
    .setDescription(
      `👥 **Participantes:** ${userIds.map((id) => `<@${id}>`).join(", ")}\n\n` +
      `📌 **Chave Pix:**\n\`${CHAVE_PIX}\`\n\n` +
      `💰 **Valor:** ${painel.valor}\n` +
      `💸 **Taxa:** ${painel.taxa}\n\n` +
      `📷 Após o pagamento, enviem o comprovante aqui.`
    )
    .setColor(0x00ff99);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("assumir_ticket").setLabel("👨‍💼 Assumir").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId("fechar_ticket").setLabel("🔒 Fechar").setStyle(ButtonStyle.Danger)
  );

  await channel.send({ embeds: [embed], components: [row] });

  log(
    guild,
    new EmbedBuilder()
      .setTitle("📥 Ticket Aberto")
      .setDescription(`Painel: **${painel.titulo}**\nParticipantes: ${userIds.map((id) => `<@${id}>`).join(", ")}`)
      .setColor(0x00ff99)
  );

  return { ok: true, channel };
}

async function tryStartQueueIfFull(guild, painelId) {
  const painel = paineis[painelId];
  if (!painel) return;

  painel.fila = painel.fila || [];
  const slots = painel.slots || 2;

  if (painel.fila.length < slots) return;

  const group = painel.fila.slice(0, slots);
  painel.fila = painel.fila.slice(slots);
  updatePanelPersist(painelId, { fila: painel.fila });

  await updatePanelMessage(guild, painelId);

  const res = await criarTicketDoPainel(guild, painelId, group);
  if (!res.ok) {
    // devolve pro topo da fila se falhar
    painel.fila = [...group, ...painel.fila];
    updatePanelPersist(painelId, { fila: painel.fila });
    await updatePanelMessage(guild, painelId);

    log(
      guild,
      new EmbedBuilder()
        .setTitle("⚠️ Falha ao criar ticket")
        .setDescription(`Painel: **${painel.titulo}**\nMotivo: ${res.error}`)
        .setColor(0xffcc00)
    );
    return;
  }

  const ch = guild.channels.cache.get(painel.channelId);
  if (ch) {
    ch.send(`🎫 Ticket criado para: ${group.map((id) => `<@${id}>`).join(", ")} → ${res.channel}`).catch(() => {});
  }
}

// =====================
// COMMANDS (SLASH)
// =====================
const cmdTicket = new SlashCommandBuilder()
  .setName("ticket")
  .setDescription("Criar painel de ticket com fila (estilo apostados FF)")
  .addStringOption((o) => o.setName("titulo").setDescription("Nome do ticket").setRequired(true))
  .addStringOption((o) => o.setName("descricao").setDescription("Descrição").setRequired(true))
  .addStringOption((o) => o.setName("valor").setDescription("Valor").setRequired(true))
  .addStringOption((o) => o.setName("taxa").setDescription("Taxa").setRequired(true))
  .addIntegerOption((o) => o.setName("slots").setDescription("Quantas pessoas entram no ticket").setRequired(true).setMinValue(1).setMaxValue(20))
  .addStringOption((o) => o.setName("rodape").setDescription("Rodapé").setRequired(false))
  .addStringOption((o) => o.setName("banner").setDescription("URL banner").setRequired(false))
  .addStringOption((o) => o.setName("cor").setDescription("HEX #RRGGBB").setRequired(false));

function preset(name, slots) {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(`Criar painel de ticket com ${slots} pessoas (apostados)`)
    .addStringOption((o) => o.setName("titulo").setDescription("Nome do ticket").setRequired(true))
    .addStringOption((o) => o.setName("descricao").setDescription("Descrição").setRequired(true))
    .addStringOption((o) => o.setName("valor").setDescription("Valor").setRequired(true))
    .addStringOption((o) => o.setName("taxa").setDescription("Taxa").setRequired(true))
    .addStringOption((o) => o.setName("rodape").setDescription("Rodapé").setRequired(false))
    .addStringOption((o) => o.setName("banner").setDescription("URL banner").setRequired(false))
    .addStringOption((o) => o.setName("cor").setDescription("HEX #RRGGBB").setRequired(false));
}

const cmdAdd = new SlashCommandBuilder()
  .setName("add")
  .setDescription("Adicionar alguém no ticket atual")
  .addUserOption((o) => o.setName("usuario").setDescription("Usuário").setRequired(true));

const cmdRemove = new SlashCommandBuilder()
  .setName("remove")
  .setDescription("Remover alguém do ticket atual")
  .addUserOption((o) => o.setName("usuario").setDescription("Usuário").setRequired(true));

const cmdPix = new SlashCommandBuilder()
  .setName("pix")
  .setDescription("Mandar chave Pix no ticket atual");

const cmdAssumir = new SlashCommandBuilder()
  .setName("assumir")
  .setDescription("Assumir o ticket atual");

const cmdFechar = new SlashCommandBuilder()
  .setName("fechar")
  .setDescription("Fechar o ticket atual");

const cmdDm = new SlashCommandBuilder()
  .setName("dm")
  .setDescription("Enviar DM para alguém (admin)")
  .addUserOption((o) => o.setName("usuario").setDescription("Usuário").setRequired(true))
  .addStringOption((o) => o.setName("mensagem").setDescription("Mensagem").setRequired(true))
  .addStringOption((o) => o.setName("motivo").setDescription("Motivo").setRequired(false));

const cmdAlerta = new SlashCommandBuilder()
  .setName("alerta")
  .setDescription("Mandar DM para todos os admins (admin)")
  .addStringOption((o) => o.setName("mensagem").setDescription("Mensagem").setRequired(true));

const cmdBan = new SlashCommandBuilder()
  .setName("ban")
  .setDescription("Banir usuário (admin)")
  .addUserOption((o) => o.setName("usuario").setDescription("Usuário").setRequired(true))
  .addStringOption((o) => o.setName("motivo").setDescription("Motivo").setRequired(false));

const cmdMute = new SlashCommandBuilder()
  .setName("mute")
  .setDescription("Dar timeout/mute (admin)")
  .addUserOption((o) => o.setName("usuario").setDescription("Usuário").setRequired(true))
  .addIntegerOption((o) => o.setName("minutos").setDescription("Minutos").setRequired(true).setMinValue(1).setMaxValue(10080))
  .addStringOption((o) => o.setName("motivo").setDescription("Motivo").setRequired(false));

const cmdUnmute = new SlashCommandBuilder()
  .setName("unmute")
  .setDescription("Remover timeout (admin)")
  .addUserOption((o) => o.setName("usuario").setDescription("Usuário").setRequired(true));

// ✅ /mensagem -> embed + marca cargo
const cmdMensagem = new SlashCommandBuilder()
  .setName("mensagem")
  .setDescription("Enviar aviso em embed marcando o cargo (admin)")
  .addStringOption((o) => o.setName("mensagem").setDescription("Texto do aviso").setRequired(true))
  .addChannelOption((o) =>
    o.setName("canal").setDescription("Canal onde o bot envia (opcional)").setRequired(false)
      .addChannelTypes(ChannelType.GuildText)
  );

// ✅ /fila -> comandos “apostados FF”
const cmdFila = new SlashCommandBuilder()
  .setName("fila")
  .setDescription("Comandos de fila estilo apostados FF (admin)")
  .addSubcommand((s) =>
    s.setName("status").setDescription("Ver status de todas as filas"))
  .addSubcommand((s) =>
    s.setName("ver")
      .setDescription("Ver fila de um painel")
      .addStringOption((o) => o.setName("painel_id").setDescription("ID do painel").setRequired(true))
  )
  .addSubcommand((s) =>
    s.setName("remover")
      .setDescription("Remover usuário da fila")
      .addStringOption((o) => o.setName("painel_id").setDescription("ID do painel").setRequired(true))
      .addUserOption((o) => o.setName("usuario").setDescription("Usuário").setRequired(true))
  )
  .addSubcommand((s) =>
    s.setName("limpar")
      .setDescription("Limpar fila de um painel")
      .addStringOption((o) => o.setName("painel_id").setDescription("ID do painel").setRequired(true))
  )
  .addSubcommand((s) =>
    s.setName("puxar")
      .setDescription("Forçar criar ticket com os primeiros slots (se tiver gente)")
      .addStringOption((o) => o.setName("painel_id").setDescription("ID do painel").setRequired(true))
  );

// =====================
// REGISTER COMMANDS
// =====================
const commands = [
  cmdTicket,
  preset("ticket1", 2),
  preset("ticket2", 4),
  preset("ticket3", 6),
  preset("ticket4", 8),
  preset("ticket5", 10),

  cmdAdd, cmdRemove, cmdPix, cmdAssumir, cmdFechar,
  cmdDm, cmdAlerta, cmdBan, cmdMute, cmdUnmute,
  cmdMensagem,
  cmdFila,
].map((c) => c.toJSON());

const rest = new REST({ version: "10" }).setToken(process.env.TOKEN);

(async () => {
  try {
    await rest.put(
      Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
      { body: commands }
    );
    console.log("✅ Comandos registrados");
  } catch (e) {
    console.error("❌ Erro ao registrar comandos:", e);
  }
})();

// =====================
// READY
// =====================
client.once("ready", () => {
  console.log(`🤖 Online como ${client.user.tag}`);
});

// =====================
// INTERACTIONS
// =====================
client.on("interactionCreate", async (interaction) => {
  try {
    // =====================
    // SLASH COMMANDS
    // =====================
    if (interaction.isChatInputCommand()) {
      const name = interaction.commandName;

      // -------- /mensagem (embed + ping cargo)
      if (name === "mensagem") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });

        const texto = interaction.options.getString("mensagem", true);
        const canal = interaction.options.getChannel("canal") || interaction.channel;

        const embed = new EmbedBuilder()
          .setTitle("📢 Aviso")
          .setDescription(texto)
          .setColor(0xffcc00)
          .setTimestamp();

        await canal.send({
          content: `<@&${CARGO_AVISO}>`,
          embeds: [embed],
          allowedMentions: { roles: [CARGO_AVISO] },
        });

        return interaction.reply({ content: "✅ Aviso enviado.", ephemeral: true });
      }

      // -------- /fila (admin)
      if (name === "fila") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });

        const sub = interaction.options.getSubcommand();

        if (sub === "status") {
          const items = Object.entries(paineis);
          if (!items.length) return interaction.reply({ content: "⚠️ Não há painéis.", ephemeral: true });

          const lines = items.slice(0, 25).map(([id, p]) => {
            const fila = p.fila?.length || 0;
            const slots = p.slots || 2;
            return `• **${p.titulo || "Painel"}** | ID: \`${id}\` | Fila: **${fila}/${slots}**`;
          });

          const embed = new EmbedBuilder()
            .setTitle("📋 Status das Filas")
            .setDescription(lines.join("\n"))
            .setColor(0x5865f2);

          return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        if (sub === "ver") {
          const painelId = interaction.options.getString("painel_id", true);
          const p = paineis[painelId];
          if (!p) return interaction.reply({ content: "❌ Painel não encontrado.", ephemeral: true });

          const fila = p.fila || [];
          const embed = new EmbedBuilder()
            .setTitle(`👥 Fila — ${p.titulo || "Painel"}`)
            .setDescription(
              `ID: \`${painelId}\`\nSlots: **${p.slots || 2}**\nNa fila: **${fila.length}**\n\n` +
              (fila.length ? fila.map((id, i) => `**${i + 1}.** <@${id}>`).join("\n") : "*Fila vazia*")
            )
            .setColor(0x5865f2);

          return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        if (sub === "remover") {
          const painelId = interaction.options.getString("painel_id", true);
          const user = interaction.options.getUser("usuario", true);
          const p = paineis[painelId];
          if (!p) return interaction.reply({ content: "❌ Painel não encontrado.", ephemeral: true });

          p.fila = p.fila || [];
          const idx = p.fila.indexOf(user.id);
          if (idx === -1) return interaction.reply({ content: "⚠️ Usuário não está na fila.", ephemeral: true });

          p.fila.splice(idx, 1);
          updatePanelPersist(painelId, { fila: p.fila });
          await updatePanelMessage(interaction.guild, painelId);

          return interaction.reply({ content: `✅ Removido <@${user.id}> da fila do painel \`${painelId}\`.`, ephemeral: true });
        }

        if (sub === "limpar") {
          const painelId = interaction.options.getString("painel_id", true);
          const p = paineis[painelId];
          if (!p) return interaction.reply({ content: "❌ Painel não encontrado.", ephemeral: true });

          updatePanelPersist(painelId, { fila: [] });
          await updatePanelMessage(interaction.guild, painelId);

          return interaction.reply({ content: `✅ Fila do painel \`${painelId}\` foi limpa.`, ephemeral: true });
        }

        if (sub === "puxar") {
          const painelId = interaction.options.getString("painel_id", true);
          const p = paineis[painelId];
          if (!p) return interaction.reply({ content: "❌ Painel não encontrado.", ephemeral: true });

          p.fila = p.fila || [];
          if (!p.fila.length) return interaction.reply({ content: "⚠️ Fila vazia.", ephemeral: true });

          // força iniciar se tiver pelo menos 1 (usa slots como limite)
          const slots = p.slots || 2;
          if (p.fila.length < 1) return interaction.reply({ content: "⚠️ Sem jogadores suficientes.", ephemeral: true });

          // se não tiver slots completos, ainda cria com os que tem? aqui eu crio SOMENTE se tiver slots completos
          if (p.fila.length < slots) {
            return interaction.reply({ content: `⚠️ Precisa ter **${slots}** na fila. Atualmente: **${p.fila.length}**.`, ephemeral: true });
          }

          await interaction.reply({ content: "✅ Puxando próxima sala...", ephemeral: true });
          await tryStartQueueIfFull(interaction.guild, painelId);
          return;
        }
      }

      // -------- criar painel /ticket e /ticket1..5
      if (name === "ticket" || name.startsWith("ticket")) {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });

        const presetSlots = {
          ticket1: 2,
          ticket2: 4,
          ticket3: 6,
          ticket4: 8,
          ticket5: 10,
        }[name];

        const painelId = Date.now().toString();
        const slots = presetSlots ?? interaction.options.getInteger("slots", true);

        const painel = {
          titulo: interaction.options.getString("titulo", true),
          descricao: interaction.options.getString("descricao", true),
          valor: interaction.options.getString("valor", true),
          taxa: interaction.options.getString("taxa", true),
          slots,
          rodape: interaction.options.getString("rodape") || "Sistema de Tickets",
          banner: interaction.options.getString("banner") || null,
          cor: interaction.options.getString("cor") || "#5865f2",
          criadoPor: interaction.user.id,
          fila: [],
          channelId: interaction.channel.id,
          messageId: null,
          criadoEm: new Date().toISOString(),
        };

        paineis[painelId] = painel;
        safeWriteJson(PAINEIS_FILE, paineis);

        const embed = new EmbedBuilder()
          .setTitle(painel.titulo)
          .setDescription(
            `${painel.descricao}\n\n` +
            `💰 **Valor:** ${painel.valor}\n` +
            `💸 **Taxa:** ${painel.taxa}\n\n` +
            `👥 **Fila:** 0/${painel.slots}\n` +
            `📌 **Na fila:** (vazia)\n\n` +
            `🆔 **Painel ID:** \`${painelId}\``
          )
          .setColor(parseColor(painel.cor))
          .setFooter({ text: painel.rodape });

        if (painel.banner) embed.setImage(painel.banner);

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`fila_${painelId}`).setLabel("🕒 Entrar na fila").setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId(`sairfila_${painelId}`).setLabel("🚪 Sair da fila").setStyle(ButtonStyle.Secondary)
        );

        const msg = await interaction.channel.send({ embeds: [embed], components: [row] });
        updatePanelPersist(painelId, { messageId: msg.id });

        return interaction.reply({ content: `✅ Painel criado. ID: \`${painelId}\` (slots: ${slots})`, ephemeral: true });
      }

      // -------- comandos gerais (alguns exigem ticket)
      const allowedOutside = new Set(["dm", "alerta", "ban", "mute", "unmute", "mensagem", "fila"]);
      if (!isTicketChannel(interaction.channel) && !allowedOutside.has(name)) {
        return interaction.reply({ content: "❌ Use este comando dentro de um ticket.", ephemeral: true });
      }

      // /add
      if (name === "add") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });
        const user = interaction.options.getUser("usuario", true);

        await interaction.channel.permissionOverwrites.edit(user.id, {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
        });

        return interaction.reply({ content: `✅ ${user} foi adicionado ao ticket.`, ephemeral: false });
      }

      // /remove
      if (name === "remove") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });
        const user = interaction.options.getUser("usuario", true);

        await interaction.channel.permissionOverwrites.delete(user.id).catch(() => {});
        return interaction.reply({ content: `✅ ${user} foi removido do ticket.`, ephemeral: false });
      }

      // /pix
      if (name === "pix") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });

        const embed = new EmbedBuilder()
          .setTitle("📌 Chave Pix")
          .setDescription(`\`${CHAVE_PIX}\``)
          .setColor(0x00ff99);

        return interaction.reply({ embeds: [embed] });
      }

      // /assumir
      if (name === "assumir") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });
        await interaction.channel.send(`👨‍💼 ${interaction.user} assumiu o ticket.`);
        return interaction.reply({ content: "✅ Ticket assumido.", ephemeral: true });
      }

      // /fechar
      if (name === "fechar") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });

        log(
          interaction.guild,
          new EmbedBuilder()
            .setTitle("🔒 Ticket Fechado")
            .setDescription(`Canal: ${interaction.channel.name}\nFechado por: ${interaction.user}`)
            .setColor(0xff0000)
        );

        await interaction.reply({ content: "🔒 Fechando ticket...", ephemeral: true });
        return interaction.channel.delete().catch(() => {});
      }

      // /dm
      if (name === "dm") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });

        const user = interaction.options.getUser("usuario", true);
        const mensagem = interaction.options.getString("mensagem", true);
        const motivo = interaction.options.getString("motivo") || "Não informado";

        const embed = new EmbedBuilder()
          .setTitle("📩 Mensagem da Administração")
          .setDescription(mensagem)
          .addFields({ name: "Motivo", value: motivo })
          .setColor(0x5865f2);

        await user.send({ embeds: [embed] }).catch(() => null);

        log(
          interaction.guild,
          new EmbedBuilder()
            .setTitle("📩 DM Enviada")
            .setDescription(`Para: ${user}\nPor: ${interaction.user}\nMotivo: ${motivo}`)
            .setColor(0x5865f2)
        );

        return interaction.reply({ content: `✅ DM enviada para ${user}.`, ephemeral: true });
      }

      // /alerta
      if (name === "alerta") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });

        const mensagem = interaction.options.getString("mensagem", true);
        const guild = interaction.guild;
        const admins = guild.members.cache.filter((m) => isAdmin(m));

        let ok = 0;
        for (const [, member] of admins) {
          const u = member.user;
          const embed = new EmbedBuilder()
            .setTitle("🚨 Alerta para Admins")
            .setDescription(mensagem)
            .setColor(0xffcc00)
            .setFooter({ text: `Enviado por: ${interaction.user.tag}` });

          const sent = await u.send({ embeds: [embed] }).then(() => true).catch(() => false);
          if (sent) ok++;
        }

        return interaction.reply({ content: `✅ Alerta enviado para ${ok}/${admins.size} admins.`, ephemeral: true });
      }

      // /ban
      if (name === "ban") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });

        const user = interaction.options.getUser("usuario", true);
        const motivo = interaction.options.getString("motivo") || "Não informado";

        await interaction.guild.members.ban(user.id, { reason: motivo }).catch(() => null);

        log(
          interaction.guild,
          new EmbedBuilder()
            .setTitle("⛔ Ban")
            .setDescription(`Usuário: ${user}\nPor: ${interaction.user}\nMotivo: ${motivo}`)
            .setColor(0xff0000)
        );

        return interaction.reply({ content: `✅ ${user} banido. Motivo: **${motivo}**`, ephemeral: true });
      }

      // /mute (timeout)
      if (name === "mute") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });

        const user = interaction.options.getUser("usuario", true);
        const minutos = interaction.options.getInteger("minutos", true);
        const motivo = interaction.options.getString("motivo") || "Não informado";

        const member = await interaction.guild.members.fetch(user.id).catch(() => null);
        if (!member) return interaction.reply({ content: "❌ Não achei esse membro no servidor.", ephemeral: true });

        const ms = minutos * 60 * 1000;
        await member.timeout(ms, motivo).catch(() => null);

        log(
          interaction.guild,
          new EmbedBuilder()
            .setTitle("🔇 Mute (Timeout)")
            .setDescription(`Usuário: ${user}\nPor: ${interaction.user}\nTempo: ${minutos} min\nMotivo: ${motivo}`)
            .setColor(0xff8800)
        );

        return interaction.reply({ content: `✅ ${user} mutado por **${minutos}** min. Motivo: **${motivo}**`, ephemeral: true });
      }

      // /unmute
      if (name === "unmute") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });

        const user = interaction.options.getUser("usuario", true);
        const member = await interaction.guild.members.fetch(user.id).catch(() => null);
        if (!member) return interaction.reply({ content: "❌ Não achei esse membro no servidor.", ephemeral: true });

        await member.timeout(null).catch(() => null);

        log(
          interaction.guild,
          new EmbedBuilder()
            .setTitle("🔊 Unmute")
            .setDescription(`Usuário: ${user}\nPor: ${interaction.user}`)
            .setColor(0x00ff99)
        );

        return interaction.reply({ content: `✅ Timeout removido de ${user}.`, ephemeral: true });
      }
    }

    // =====================
    // BUTTONS (QUEUE)
    // =====================
    if (interaction.isButton()) {
      const { customId } = interaction;

      // entrar fila
      if (customId.startsWith("fila_")) {
        const painelId = customId.split("_")[1];
        const painel = paineis[painelId];
        if (!painel) return interaction.reply({ content: "❌ Painel inválido.", ephemeral: true });

        const uid = interaction.user.id;
        painel.fila = painel.fila || [];

        if (painel.fila.includes(uid)) {
          const pos = painel.fila.indexOf(uid) + 1;
          return interaction.reply({ content: `⚠️ Você já está na fila. Posição: **${pos}/${painel.slots}**`, ephemeral: true });
        }

        // limita ticket por user
        if (countUserTickets(interaction.guild, uid) >= MAX_TICKETS_USER) {
          return interaction.reply({ content: "❌ Você atingiu o limite de tickets abertos.", ephemeral: true });
        }

        painel.fila.push(uid);
        updatePanelPersist(painelId, { fila: painel.fila });

        await interaction.reply({ content: `✅ Entrou na fila! (${painel.fila.length}/${painel.slots})`, ephemeral: true });
        await updatePanelMessage(interaction.guild, painelId);

        // tenta iniciar se completou
        await tryStartQueueIfFull(interaction.guild, painelId);
      }

      // sair fila
      if (customId.startsWith("sairfila_")) {
        const painelId = customId.split("_")[1];
        const painel = paineis[painelId];
        if (!painel) return interaction.reply({ content: "❌ Painel inválido.", ephemeral: true });

        const uid = interaction.user.id;
        painel.fila = painel.fila || [];

        const idx = painel.fila.indexOf(uid);
        if (idx === -1) return interaction.reply({ content: "⚠️ Você não está na fila.", ephemeral: true });

        painel.fila.splice(idx, 1);
        updatePanelPersist(painelId, { fila: painel.fila });

        await interaction.reply({ content: "✅ Você saiu da fila.", ephemeral: true });
        await updatePanelMessage(interaction.guild, painelId);
      }

      // assumir ticket (botão)
      if (customId === "assumir_ticket") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });
        await interaction.channel.send(`👨‍💼 ${interaction.user} assumiu o ticket.`);
        return interaction.reply({ content: "✅", ephemeral: true });
      }

      // fechar ticket (botão)
      if (customId === "fechar_ticket") {
        if (!isAdmin(interaction.member)) return interaction.reply({ content: "❌ Apenas admins.", ephemeral: true });

        log(
          interaction.guild,
          new EmbedBuilder()
            .setTitle("🔒 Ticket Fechado")
            .setDescription(`Canal: ${interaction.channel.name}\nFechado por: ${interaction.user}`)
            .setColor(0xff0000)
        );

        await interaction.reply({ content: "🔒 Fechando...", ephemeral: true });
        return interaction.channel.delete().catch(() => {});
      }
    }
  } catch (err) {
    console.error("Erro interactionCreate:", err);
    if (interaction?.isRepliable()) {
      interaction.reply({ content: "❌ Erro interno. Veja o console.", ephemeral: true }).catch(() => {});
    }
  }
});

client.login(process.env.TOKEN);
