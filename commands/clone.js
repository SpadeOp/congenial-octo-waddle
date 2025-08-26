const { SlashCommandBuilder, PermissionFlagsBits, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ChannelType } = require('discord.js');
const PremiumUI = require('../utils/premiumUI');
const InteractionHelper = require('../utils/interactionHelper');
const config = require('../config/config.json');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('clone')
        .setDescription('Clone a server using backup restoration system')
        .addSubcommand(subcommand =>
            subcommand
                .setName('create')
                .setDescription('Create a clone backup of this server')
                .addStringOption(option =>
                    option.setName('name')
                        .setDescription('Name for the clone backup')
                        .setRequired(true)))
        .addSubcommand(subcommand =>
            subcommand
                .setName('restore')
                .setDescription('Restore from a clone backup to recreate a server')
                .addStringOption(option =>
                    option.setName('backup_id')
                        .setDescription('Backup ID to restore from')
                        .setRequired(true)))
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction, client, database, logger) {
        // Check if command is used in a guild
        if (!interaction.guild) {
            return InteractionHelper.safeReply(interaction, {
                content: '✗ This command can only be used in servers, not in DMs.',
                ephemeral: true
            }, 'clone');
        }

        // Check if member exists and has permissions
        if (!interaction.member || !interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
            return InteractionHelper.safeReply(interaction, {
                content: '❌ You need Administrator permission to use this command.',
                ephemeral: true
            }, 'clone');
        }

        const subcommand = interaction.options.getSubcommand();

        switch (subcommand) {
            case 'create':
                await module.exports.createCloneBackup(interaction, database, logger);
                break;
            case 'restore':
                await module.exports.showRestoreModal(interaction);
                break;
        }
    },

    async createCloneBackup(interaction, database, logger) {
        const name = interaction.options.getString('name');
        
        if (!await InteractionHelper.safeDefer(interaction, {}, 'clone')) {
            return; // Interaction expired
        }

        try {
            const guild = interaction.guild;
            const backupId = `clone_${Date.now()}`;

            const backupData = {
                id: backupId,
                name: `[CLONE] ${name}`,
                guildId: guild.id,
                guildName: guild.name,
                createdBy: interaction.user.id,
                createdAt: Date.now(),
                isCloneBackup: true,
                includeMessages: false,
                includeBans: true,
                includeSettings: true,
                data: {}
            };

            // Backup guild info
            backupData.data.guild = {
                name: guild.name,
                description: guild.description,
                icon: guild.iconURL({ dynamic: true, size: 1024 }),
                banner: guild.bannerURL({ dynamic: true, size: 1024 }),
                splash: guild.splashURL({ dynamic: true, size: 1024 }),
                verificationLevel: guild.verificationLevel,
                defaultMessageNotifications: guild.defaultMessageNotifications,
                explicitContentFilter: guild.explicitContentFilter,
                preferredLocale: guild.preferredLocale,
                afkChannelId: guild.afkChannelId,
                afkTimeout: guild.afkTimeout,
                systemChannelId: guild.systemChannelId,
                systemChannelFlags: guild.systemChannelFlags,
                rulesChannelId: guild.rulesChannelId,
                publicUpdatesChannelId: guild.publicUpdatesChannelId
            };

            // Backup roles
            backupData.data.roles = guild.roles.cache
                .filter(role => role.id !== guild.id) // Exclude @everyone
                .map(role => ({
                    id: role.id,
                    name: role.name,
                    color: role.color,
                    permissions: role.permissions.bitfield.toString(),
                    position: role.position,
                    hoist: role.hoist,
                    mentionable: role.mentionable,
                    managed: role.managed
                }));

            // Backup categories and channels
            backupData.data.categories = [];
            backupData.data.channels = [];

            guild.channels.cache
                .filter(channel => channel.type === ChannelType.GuildCategory)
                .sort((a, b) => a.position - b.position)
                .forEach(category => {
                    const categoryData = {
                        id: category.id,
                        name: category.name,
                        position: category.position,
                        permissionOverwrites: category.permissionOverwrites.cache.map(overwrite => ({
                            id: overwrite.id,
                            type: overwrite.type,
                            allow: overwrite.allow.bitfield.toString(),
                            deny: overwrite.deny.bitfield.toString()
                        }))
                    };
                    backupData.data.categories.push(categoryData);
                });

            for (const channel of guild.channels.cache.values()) {
                if (channel.type === ChannelType.GuildCategory) continue;

                const channelData = {
                    id: channel.id,
                    name: channel.name,
                    type: channel.type,
                    position: channel.position,
                    parentId: channel.parentId,
                    topic: channel.topic,
                    nsfw: channel.nsfw,
                    bitrate: channel.bitrate,
                    userLimit: channel.userLimit,
                    rateLimitPerUser: channel.rateLimitPerUser,
                    permissionOverwrites: channel.permissionOverwrites.cache.map(overwrite => ({
                        id: overwrite.id,
                        type: overwrite.type,
                        allow: overwrite.allow.bitfield.toString(),
                        deny: overwrite.deny.bitfield.toString()
                    }))
                };

                backupData.data.channels.push(channelData);
            }

            // Backup emojis
            backupData.data.emojis = guild.emojis.cache.map(emoji => ({
                id: emoji.id,
                name: emoji.name,
                url: emoji.url,
                animated: emoji.animated,
                managed: emoji.managed,
                requiresColons: emoji.requiresColons,
                available: emoji.available
            }));

            // Backup bans
            try {
                const bans = await guild.bans.fetch();
                backupData.data.bans = bans.map(ban => ({
                    userId: ban.user.id,
                    userTag: ban.user.tag,
                    reason: ban.reason
                }));
            } catch (error) {
                backupData.data.bans = [];
            }

            // Backup bot settings
            const serverConfig = database.getServerConfig(guild.id);
            backupData.data.botSettings = {
                automod: serverConfig.automod || {},
                welcome: serverConfig.welcome || {},
                moderation: {
                    logChannel: serverConfig.logChannel,
                    muteRole: serverConfig.muteRole,
                    autoWarnPunishment: serverConfig.autoWarnPunishment,
                    autoWarnThreshold: serverConfig.autoWarnThreshold
                },
                economy: serverConfig.economy || {},
                leveling: serverConfig.leveling || {}
            };

            // Store clone backup in global clone storage (separate from regular backups)
            const globalClones = database.loadJSON('clones.json') || {};
            globalClones[backupId] = backupData;
            database.saveJSON('clones.json', globalClones);

            // Log the action
            logger.logModerationAction(guild.id, {
                action: 'clone_backup_created',
                moderator: interaction.user,
                details: { backupId, name }
            });

            const embed = PremiumUI.createSuccessEmbed(
                'Clone Backup Created',
                `Server clone backup has been created successfully!`
            );

            const stats = {
                roles: backupData.data.roles.length,
                categories: backupData.data.categories.length,
                channels: backupData.data.channels.length,
                emojis: backupData.data.emojis.length,
                bans: backupData.data.bans?.length || 0
            };

            embed.addFields(
                { name: `⭐ Clone Backup ID`, value: `\`${backupId}\``, inline: false },
                { name: `✨ Contents`, value: `\`\`\`yaml\nRoles: ${stats.roles}\nCategories: ${stats.categories}\nChannels: ${stats.channels}\nEmojis: ${stats.emojis}\nBans: ${stats.bans}\`\`\``, inline: false },
                { name: `✧ How to Clone`, value: `1. Go to your new server\n2. Use \`/clone restore backup_id:${backupId}\`\n3. Follow the confirmation process\n4. Your server will be cloned!`, inline: false },
                { name: `⚠️ Important`, value: '**Save this Backup ID!** You need it to restore the clone in another server.', inline: false }
            );

            await interaction.editReply({ embeds: [embed] });

        } catch (error) {
            console.error('Clone backup creation error:', error);
            await interaction.editReply({
                content: '❌ Failed to create clone backup. Please check bot permissions and try again.'
            });
        }
    },

    async showRestoreModal(interaction) {
        const backupId = interaction.options.getString('backup_id');

        // Create modal for restore confirmation
        const modal = new ModalBuilder()
            .setCustomId('clone_restore_modal')
            .setTitle('○ CLONE RESTORE - CONFIRMATION');

        const passwordInput = new TextInputBuilder()
            .setCustomId('clone_password')
            .setLabel('Enter the clone password:')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('Password required to proceed...')
            .setRequired(true)
            .setMaxLength(50);

        const backupIdInput = new TextInputBuilder()
            .setCustomId('clone_backup_id')
            .setLabel('Confirm Backup ID:')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(backupId)
            .setValue(backupId)
            .setRequired(true)
            .setMaxLength(50);

        const confirmInput = new TextInputBuilder()
            .setCustomId('clone_confirm')
            .setLabel('Type RESTORE to proceed:')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('Type RESTORE in all caps')
            .setRequired(true)
            .setMaxLength(7);

        const warningInput = new TextInputBuilder()
            .setCustomId('clone_warning')
            .setLabel('This will OVERWRITE your current server!')
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('Type: I understand this will completely replace my current server')
            .setRequired(true)
            .setMaxLength(100);

        const passwordRow = new ActionRowBuilder().addComponents(passwordInput);
        const backupRow = new ActionRowBuilder().addComponents(backupIdInput);
        const confirmRow = new ActionRowBuilder().addComponents(confirmInput);
        const warningRow = new ActionRowBuilder().addComponents(warningInput);

        modal.addComponents(passwordRow, backupRow, confirmRow, warningRow);

        await interaction.showModal(modal);
    },

    async handleCloneRestoreModal(interaction, database, logger) {
        const password = interaction.fields.getTextInputValue('clone_password');
        const backupId = interaction.fields.getTextInputValue('clone_backup_id');
        const confirm = interaction.fields.getTextInputValue('clone_confirm');
        const warningConfirm = interaction.fields.getTextInputValue('clone_warning');

        // First reply to acknowledge the interaction
        await interaction.reply({
            content: '⚠️ Processing clone restore request...',
            flags: 64
        });

        // Check password
        if (password !== 'yourmomexplodes') {
            return interaction.editReply({
                content: '✗ Invalid password. Clone restore cancelled.',
                flags: 64
            });
        }

        // Check confirmation
        if (confirm !== 'RESTORE') {
            return interaction.editReply({
                content: '✗ Confirmation failed. You must type RESTORE in all caps.',
                flags: 64
            });
        }

        // Check warning confirmation
        if (!warningConfirm.toLowerCase().includes('i understand')) {
            return interaction.editReply({
                content: '✗ You must confirm you understand this will overwrite your server.',
                flags: 64
            });
        }

        await interaction.editReply({
            content: '○ **CLONE RESTORE INITIATED** - Starting server restoration...',
            flags: 64
        });

        try {
            // Load clone backup
            const globalClones = database.loadJSON('clones.json') || {};
            const backup = globalClones[backupId];

            if (!backup) {
                return interaction.editReply({
                    content: '✗ Clone backup not found. Please check the backup ID.'
                });
            }

            const guild = interaction.guild;
            
            // Log the restore operation
            logger.logModerationAction(guild.id, {
                action: 'clone_restore',
                moderator: interaction.user,
                details: { backupId, originalServer: backup.guildName }
            });

            // Restore in phases to prevent rate limits
            await interaction.editReply({
                content: '○ **Phase 1/4**: Clearing current server structure...'
            });

            // Clear current server
            await this.clearServer(guild);

            await interaction.editReply({
                content: '○ **Phase 2/4**: Restoring server settings...'
            });

            // Restore server settings
            await this.restoreGuildSettings(guild, backup.data.guild);

            await interaction.editReply({
                content: '○ **Phase 3/4**: Restoring roles...'
            });

            // Restore roles
            await this.restoreRoles(guild, backup.data.roles);

            await interaction.editReply({
                content: '○ **Phase 4/4**: Restoring channels...'
            });

            // Restore channels
            await this.restoreChannels(guild, backup.data.categories, backup.data.channels);

            // Restore bans if included
            if (backup.includeBans && backup.data.bans) {
                await this.restoreBans(guild, backup.data.bans);
            }

            // Restore bot settings if included
            if (backup.includeSettings && backup.data.botSettings) {
                database.updateServerConfig(guild.id, backup.data.botSettings);
            }

            const embed = PremiumUI.createSuccessEmbed(
                'Clone Restored Successfully',
                `Server has been cloned from "${backup.guildName}"`
            );

            embed.addFields(
                { name: `⭐ Original Server`, value: `${backup.guildName}`, inline: true },
                { name: `✨ Backup ID`, value: `\`${backup.id}\``, inline: true },
                { name: `✧ Restored By`, value: `${interaction.user.tag}`, inline: true },
                { name: `✓ Status`, value: 'Clone restoration completed successfully', inline: false }
            );

            // Try to send to a general channel
            let reportChannel = guild.channels.cache.find(ch => 
                ch.type === ChannelType.GuildText && 
                (ch.name.includes('general') || ch.name.includes('chat'))
            );

            if (!reportChannel) {
                reportChannel = guild.channels.cache.find(ch => ch.type === ChannelType.GuildText);
            }

            if (reportChannel) {
                await reportChannel.send({ embeds: [embed] });
            }

            await interaction.editReply({
                content: `✓ **CLONE RESTORED**\n\n○ Server "${backup.guildName}" has been successfully cloned to this server!\n\nCheck the server for the complete cloned structure.`
            });

        } catch (error) {
            console.error('Clone restore error:', error);
            try {
                await interaction.editReply({
                    content: '✗ Clone restore failed. Server may be partially restored. Check console for details.'
                });
            } catch (e) {
                // Interaction might be gone
            }
        }
    },

    async clearServer(guild) {
        // Delete ALL channels (including system channels for complete clone)
        const channelsToDelete = guild.channels.cache.filter(() => true);
        let deletedChannels = 0;

        for (const channel of channelsToDelete.values()) {
            try {
                await channel.delete('Clone restore - clearing all channels');
                deletedChannels++;
            } catch (error) {
                // Continue if channel can't be deleted
            }
        }

        // Delete all roles except @everyone and managed roles
        const rolesToDelete = guild.roles.cache.filter(role => 
            role.id !== guild.id && !role.managed && role.editable
        );
        let deletedRoles = 0;

        for (const role of rolesToDelete.values()) {
            try {
                await role.delete('Clone restore - clearing all roles');
                deletedRoles++;
            } catch (error) {
                // Continue if role can't be deleted
            }
        }

        console.log(`Cleared server: ${deletedChannels} channels, ${deletedRoles} roles deleted`);
    },

    async restoreGuildSettings(guild, guildData) {
        try {
            const updates = {};
            if (guildData.name) updates.name = guildData.name;
            if (guildData.description) updates.description = guildData.description;
            if (guildData.verificationLevel !== undefined) updates.verificationLevel = guildData.verificationLevel;
            if (guildData.defaultMessageNotifications !== undefined) updates.defaultMessageNotifications = guildData.defaultMessageNotifications;
            if (guildData.explicitContentFilter !== undefined) updates.explicitContentFilter = guildData.explicitContentFilter;

            if (Object.keys(updates).length > 0) {
                await guild.edit(updates);
            }
        } catch (error) {
            console.error('Error restoring guild settings:', error);
        }
    },

    async restoreRoles(guild, rolesData) {
        try {
            // Create new roles
            for (const roleData of rolesData.sort((a, b) => a.position - b.position)) {
                try {
                    await guild.roles.create({
                        name: roleData.name,
                        color: roleData.color,
                        permissions: roleData.permissions,
                        hoist: roleData.hoist,
                        mentionable: roleData.mentionable,
                        reason: 'Clone restoration'
                    });
                } catch (error) {
                    console.error('Error creating role:', roleData.name, error);
                }
            }
        } catch (error) {
            console.error('Error restoring roles:', error);
        }
    },

    async restoreChannels(guild, categoriesData, channelsData) {
        try {
            // Create categories first
            const categoryMap = new Map();
            for (const categoryData of categoriesData.sort((a, b) => a.position - b.position)) {
                try {
                    const category = await guild.channels.create({
                        name: categoryData.name,
                        type: ChannelType.GuildCategory,
                        reason: 'Clone restoration'
                    });
                    categoryMap.set(categoryData.id, category.id);
                } catch (error) {
                    console.error('Error creating category:', categoryData.name, error);
                }
            }

            // Create channels
            for (const channelData of channelsData.sort((a, b) => a.position - b.position)) {
                try {
                    const createOptions = {
                        name: channelData.name,
                        type: channelData.type,
                        topic: channelData.topic,
                        nsfw: channelData.nsfw,
                        bitrate: channelData.bitrate,
                        userLimit: channelData.userLimit,
                        rateLimitPerUser: channelData.rateLimitPerUser,
                        parent: categoryMap.get(channelData.parentId),
                        reason: 'Clone restoration'
                    };

                    await guild.channels.create(createOptions);
                } catch (error) {
                    console.error('Error creating channel:', channelData.name, error);
                }
            }
        } catch (error) {
            console.error('Error restoring channels:', error);
        }
    },

    async restoreBans(guild, bansData) {
        try {
            for (const banData of bansData) {
                try {
                    await guild.bans.create(banData.userId, {
                        reason: `Clone restored ban: ${banData.reason || 'No reason provided'}`
                    });
                } catch (error) {
                    // Skip if user is already banned or can't be banned
                }
            }
        } catch (error) {
            console.error('Error restoring bans:', error);
        }
    }
};