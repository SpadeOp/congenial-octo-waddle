const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');
const PremiumUI = require('../utils/premiumUI');
const config = require('../config/config.json');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('audit')
        .setDescription('Advanced server audit and security system')
        .addSubcommand(subcommand =>
            subcommand
                .setName('scan')
                .setDescription('Perform security scan of the server')
                .addStringOption(option =>
                    option.setName('type')
                        .setDescription('Type of scan to perform')
                        .addChoices(
                            { name: 'Quick Scan', value: 'quick' },
                            { name: 'Deep Scan', value: 'deep' },
                            { name: 'Permission Audit', value: 'permissions' },
                            { name: 'Bot Security', value: 'bots' },
                            { name: 'Channel Security', value: 'channels' }
                        )))
        .addSubcommand(subcommand =>
            subcommand
                .setName('logs')
                .setDescription('View audit logs')
                .addStringOption(option =>
                    option.setName('action_type')
                        .setDescription('Filter by action type')
                        .addChoices(
                            { name: 'Member Join/Leave', value: 'member' },
                            { name: 'Role Changes', value: 'role' },
                            { name: 'Channel Changes', value: 'channel' },
                            { name: 'Message Actions', value: 'message' },
                            { name: 'Permission Changes', value: 'permission' }
                        ))
                .addIntegerOption(option =>
                    option.setName('limit')
                        .setDescription('Number of logs to show (default: 10)')
                        .setMinValue(1)
                        .setMaxValue(50)))
        .addSubcommand(subcommand =>
            subcommand
                .setName('report')
                .setDescription('Generate comprehensive security report'))
        .addSubcommand(subcommand =>
            subcommand
                .setName('monitor')
                .setDescription('Setup real-time monitoring')
                .addChannelOption(option =>
                    option.setName('log_channel')
                        .setDescription('Channel for audit logs')
                        .setRequired(true))
                .addBooleanOption(option =>
                    option.setName('member_tracking')
                        .setDescription('Track member join/leave'))
                .addBooleanOption(option =>
                    option.setName('permission_alerts')
                        .setDescription('Alert on dangerous permission changes'))
                .addBooleanOption(option =>
                    option.setName('bot_alerts')
                        .setDescription('Alert when bots are added'))),

    async execute(interaction, client, database, logger) {
        // Check if command is used in a guild
        if (!interaction.guild) {
            return interaction.editReply({
                content: '✗ This command can only be used in servers, not in DMs.',
                flags: 64
            });
        }

        // Check if member exists and has permissions
        if (!interaction.member || !interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
            return interaction.editReply({
                content: '❌ You need Administrator permission to use audit commands.',
                flags: 64
            });
        }

        // Defer reply with timeout handling
        try {
            await interaction.deferReply();
        } catch (error) {
            if (error.code === 10062) {
                console.log('[AUDIT] Interaction expired during defer');
                return;
            }
            throw error;
        }

        const subcommand = interaction.options.getSubcommand();

        switch (subcommand) {
            case 'scan':
                await module.exports.performScan(interaction, database);
                break;
            case 'logs':
                await module.exports.viewAuditLogs(interaction, database);
                break;
            case 'report':
                await module.exports.generateReport(interaction, database);
                break;
            case 'monitor':
                await module.exports.setupMonitoring(interaction, database);
                break;
        }
    },

    async performScan(interaction, database) {
        const scanType = interaction.options.getString('type') || 'quick';
        
        await interaction.deferReply();

        let scanResults = {};

        try {
            switch (scanType) {
                case 'quick':
                    scanResults = await this.performQuickScan(interaction.guild);
                    break;
                case 'deep':
                    scanResults = await this.performDeepScan(interaction.guild);
                    break;
                case 'permissions':
                    scanResults = await this.auditPermissions(interaction.guild);
                    break;
                case 'bots':
                    scanResults = await this.auditBots(interaction.guild);
                    break;
                case 'channels':
                    scanResults = await this.auditChannels(interaction.guild);
                    break;
            }

            const embed = this.createScanResultsEmbed(scanType, scanResults);
            await interaction.editReply({ embeds: [embed] });

        } catch (error) {
            console.error('Audit scan error:', error);
            await interaction.editReply({
                content: '❌ Error performing scan. Please try again.'
            });
        }
    },

    async performQuickScan(guild) {
        const results = {
            memberCount: guild.memberCount,
            botCount: guild.members.cache.filter(m => m.user.bot).size,
            roleCount: guild.roles.cache.size,
            channelCount: guild.channels.cache.size,
            adminCount: guild.members.cache.filter(m => m.permissions.has(PermissionFlagsBits.Administrator)).size,
            recentJoins: guild.members.cache.filter(m => Date.now() - m.joinedTimestamp < 86400000).size,
            suspiciousMembers: 0,
            securityScore: 0
        };

        // Calculate security score
        let score = 100;
        
        // Deduct points for security issues
        if (results.adminCount > Math.ceil(results.memberCount * 0.05)) score -= 10; // Too many admins
        if (results.botCount > Math.ceil(results.memberCount * 0.1)) score -= 15; // Too many bots
        if (results.recentJoins > Math.ceil(results.memberCount * 0.1)) score -= 20; // Potential raid
        
        // Check for default permissions that are too permissive
        const everyoneRole = guild.roles.everyone;
        if (everyoneRole.permissions.has(PermissionFlagsBits.MentionEveryone)) score -= 15;
        if (everyoneRole.permissions.has(PermissionFlagsBits.ManageMessages)) score -= 20;
        
        results.securityScore = Math.max(0, score);
        
        return results;
    },

    async performDeepScan(guild) {
        const quickResults = await this.performQuickScan(guild);
        
        // Additional deep scan checks
        const duplicateNames = new Map();
        const suspiciousPatterns = [];
        const oldAccounts = [];
        const newAccounts = [];

        guild.members.cache.forEach(member => {
            // Check for duplicate display names
            const name = member.displayName.toLowerCase();
            if (duplicateNames.has(name)) {
                duplicateNames.set(name, duplicateNames.get(name) + 1);
            } else {
                duplicateNames.set(name, 1);
            }

            // Check account age
            const accountAge = Date.now() - member.user.createdTimestamp;
            if (accountAge < 7 * 24 * 60 * 60 * 1000) { // Less than 7 days
                newAccounts.push(member);
            }

            // Check for suspicious patterns
            if (member.user.username.match(/^[a-z]+\d{4}$/)) {
                suspiciousPatterns.push(member);
            }
        });

        return {
            ...quickResults,
            duplicateNames: Array.from(duplicateNames.entries()).filter(([name, count]) => count > 1),
            suspiciousPatterns: suspiciousPatterns.length,
            newAccounts: newAccounts.length,
            vulnerableChannels: guild.channels.cache.filter(c => 
                c.type === 0 && c.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.SendMessages)
            ).size
        };
    },

    async auditPermissions(guild) {
        const dangerousPerms = [
            PermissionFlagsBits.Administrator,
            PermissionFlagsBits.ManageGuild,
            PermissionFlagsBits.ManageRoles,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.BanMembers,
            PermissionFlagsBits.KickMembers
        ];

        const permissionAudit = {
            adminRoles: [],
            dangerousRoles: [],
            overprivilegedMembers: [],
            botPermissions: []
        };

        // Audit roles
        guild.roles.cache.forEach(role => {
            if (role.permissions.has(PermissionFlagsBits.Administrator)) {
                permissionAudit.adminRoles.push({
                    name: role.name,
                    memberCount: role.members.size,
                    color: role.hexColor
                });
            }

            const hasDangerousPerms = dangerousPerms.some(perm => role.permissions.has(perm));
            if (hasDangerousPerms && !role.permissions.has(PermissionFlagsBits.Administrator)) {
                permissionAudit.dangerousRoles.push({
                    name: role.name,
                    permissions: dangerousPerms.filter(perm => role.permissions.has(perm)),
                    memberCount: role.members.size
                });
            }
        });

        // Audit bot permissions
        guild.members.cache
            .filter(m => m.user.bot)
            .forEach(bot => {
                const dangerousPerms = bot.permissions.toArray()
                    .filter(perm => [
                        'Administrator',
                        'ManageGuild',
                        'ManageRoles',
                        'ManageChannels',
                        'BanMembers'
                    ].includes(perm));

                if (dangerousPerms.length > 0) {
                    permissionAudit.botPermissions.push({
                        name: bot.user.username,
                        permissions: dangerousPerms
                    });
                }
            });

        return permissionAudit;
    },

    async auditBots(guild) {
        const bots = guild.members.cache.filter(m => m.user.bot);
        
        const botAudit = {
            totalBots: bots.size,
            activeBots: bots.filter(b => b.presence?.status !== 'offline').size,
            adminBots: bots.filter(b => b.permissions.has(PermissionFlagsBits.Administrator)).size,
            recentBots: bots.filter(b => Date.now() - b.joinedTimestamp < 7 * 24 * 60 * 60 * 1000).size,
            unverifiedBots: bots.filter(b => !b.user.flags?.has('VerifiedBot')).size,
            botList: bots.map(bot => ({
                name: bot.user.username,
                id: bot.id,
                joinedAt: bot.joinedTimestamp,
                hasAdmin: bot.permissions.has(PermissionFlagsBits.Administrator),
                verified: bot.user.flags?.has('VerifiedBot') || false
            }))
        };

        return botAudit;
    },

    async auditChannels(guild) {
        const channels = guild.channels.cache;
        
        const channelAudit = {
            totalChannels: channels.size,
            publicChannels: 0,
            everyoneCanSend: 0,
            noPermissionChannels: 0,
            vulnerableChannels: []
        };

        channels.forEach(channel => {
            if (channel.type === 0) { // Text channel
                const everyonePerms = channel.permissionsFor(guild.roles.everyone);
                
                if (everyonePerms?.has(PermissionFlagsBits.ViewChannel)) {
                    channelAudit.publicChannels++;
                }
                
                if (everyonePerms?.has(PermissionFlagsBits.SendMessages)) {
                    channelAudit.everyoneCanSend++;
                }

                // Check for channels with no permission overwrites
                if (channel.permissionOverwrites.cache.size === 0) {
                    channelAudit.noPermissionChannels++;
                }

                // Identify potentially vulnerable channels
                if (everyonePerms?.has([
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.MentionEveryone
                ])) {
                    channelAudit.vulnerableChannels.push(channel.name);
                }
            }
        });

        return channelAudit;
    },

    createScanResultsEmbed(scanType, results) {
        const embed = PremiumUI.createPremiumEmbed({
            title: `🛡️ Security Audit Results`,
            description: PremiumUI.createGradientDescription(`${scanType.charAt(0).toUpperCase() + scanType.slice(1)} scan completed`),
            color: results.securityScore >= 80 ? config.colors.success : 
                   results.securityScore >= 60 ? config.colors.warning : config.colors.error
        });

        if (scanType === 'quick' || scanType === 'deep') {
            embed.addFields(
                { 
                    name: `⭐ Security Score`, 
                    value: `\`\`\`yaml\n${results.securityScore}/100\n${this.getSecurityRating(results.securityScore)}\`\`\``, 
                    inline: true 
                },
                {
                    name: `✨ Server Stats`,
                    value: `\`\`\`yaml\nMembers: ${results.memberCount}\nBots: ${results.botCount}\nRoles: ${results.roleCount}\nChannels: ${results.channelCount}\`\`\``,
                    inline: true
                },
                {
                    name: `✧ Security Stats`,
                    value: `\`\`\`yaml\nAdmins: ${results.adminCount}\nRecent Joins: ${results.recentJoins}\nSuspicious: ${results.suspiciousMembers}\`\`\``,
                    inline: true
                }
            );

            if (scanType === 'deep') {
                embed.addFields(
                    {
                        name: `⚠️ Deep Scan Results`,
                        value: `\`\`\`yaml\nDuplicate Names: ${results.duplicateNames.length}\nNew Accounts: ${results.newAccounts}\nSuspicious Patterns: ${results.suspiciousPatterns}\nVulnerable Channels: ${results.vulnerableChannels}\`\`\``,
                        inline: false
                    }
                );
            }
        }

        return embed;
    },

    getSecurityRating(score) {
        if (score >= 90) return 'Excellent';
        if (score >= 80) return 'Good';
        if (score >= 70) return 'Fair';
        if (score >= 60) return 'Poor';
        return 'Critical';
    },

    async viewAuditLogs(interaction, database) {
        const actionType = interaction.options.getString('action_type');
        const limit = interaction.options.getInteger('limit') || 10;

        try {
            // Check if bot has permission to view audit logs
            if (!interaction.guild.members.me.permissions.has(PermissionFlagsBits.ViewAuditLog)) {
                const embed = PremiumUI.createErrorEmbed(
                    'Missing Permissions',
                    'I need "View Audit Log" permission to access server audit logs.',
                    { client: interaction.client }
                );
                return await interaction.editReply({ embeds: [embed] });
            }

            // Map action types to Discord audit log types
            const actionTypeMap = {
                'member': ['MEMBER_JOIN', 'MEMBER_LEAVE', 'MEMBER_UPDATE', 'MEMBER_KICK', 'MEMBER_BAN_ADD', 'MEMBER_BAN_REMOVE'],
                'role': ['ROLE_CREATE', 'ROLE_DELETE', 'ROLE_UPDATE', 'MEMBER_ROLE_UPDATE'],
                'channel': ['CHANNEL_CREATE', 'CHANNEL_DELETE', 'CHANNEL_UPDATE', 'CHANNEL_OVERWRITE_CREATE', 'CHANNEL_OVERWRITE_UPDATE', 'CHANNEL_OVERWRITE_DELETE'],
                'message': ['MESSAGE_DELETE', 'MESSAGE_BULK_DELETE', 'MESSAGE_PIN', 'MESSAGE_UNPIN'],
                'permission': ['ROLE_UPDATE', 'CHANNEL_OVERWRITE_CREATE', 'CHANNEL_OVERWRITE_UPDATE', 'GUILD_UPDATE']
            };

            const fetchOptions = { limit: Math.min(limit, 50) };
            
            // Add action type filter if specified
            if (actionType && actionTypeMap[actionType]) {
                // Discord.js doesn't support multiple action types in one call, so we'll fetch all and filter
                fetchOptions.limit = 100; // Fetch more to ensure we get enough after filtering
            }

            const auditLogs = await interaction.guild.fetchAuditLogs(fetchOptions);
            let entries = Array.from(auditLogs.entries.values());

            // Filter by action type if specified
            if (actionType && actionTypeMap[actionType]) {
                entries = entries.filter(entry => 
                    actionTypeMap[actionType].includes(entry.action) ||
                    actionTypeMap[actionType].some(action => entry.action.toString().includes(action))
                );
            }

            // Limit to requested amount
            entries = entries.slice(0, limit);

            const embed = PremiumUI.createPremiumEmbed({
                title: `🛡️ Server Audit Logs`,
                description: PremiumUI.createGradientDescription(
                    actionType ? `Recent ${actionType} activities` : 'Recent server activities'
                ),
                color: config.colors.primary
            });

            if (entries.length === 0) {
                embed.addFields({
                    name: '📋 No Entries Found',
                    value: 'No audit log entries found for the specified criteria.',
                    inline: false
                });
            } else {
                entries.forEach((entry, index) => {
                    const action = this.formatAuditAction(entry.action);
                    const executor = entry.executor ? entry.executor.username : 'Unknown';
                    const target = entry.target ? this.formatAuditTarget(entry) : 'Unknown';
                    const timestamp = `<t:${Math.floor(entry.createdTimestamp / 1000)}:R>`;
                    
                    let description = `\`\`\`yaml\nAction: ${action}\nBy: ${executor}\nTarget: ${target}\nWhen: ${timestamp.replace('<t:', '').replace(':R>', ' ago')}\`\`\``;
                    
                    if (entry.reason) {
                        description += `📝 **Reason:** ${entry.reason}`;
                    }

                    // Add specific details based on action type
                    if (entry.changes && entry.changes.length > 0) {
                        const changes = entry.changes.slice(0, 2).map(change => {
                            if (change.key === 'name') return `\`${change.old}\` → \`${change.new}\``;
                            if (change.key === 'permissions') return `Permissions modified`;
                            if (change.key === 'roles') return `Roles updated`;
                            return `${change.key} changed`;
                        }).join(' • ');
                        description += `\n🔄 **Changes:** ${changes}`;
                    }

                    embed.addFields({
                        name: `${this.getActionEmoji(entry.action)} ${action}`,
                        value: description,
                        inline: true
                    });
                });
            }

            // Add footer with additional info
            embed.setFooter({ 
                text: `Showing ${entries.length} of ${auditLogs.entries.size} total entries • Use filters to narrow results` 
            });

            await interaction.editReply({ embeds: [embed] });

        } catch (error) {
            console.error('Error fetching audit logs:', error);
            const embed = PremiumUI.createErrorEmbed(
                'Error Fetching Audit Logs',
                'Failed to retrieve audit logs. Please ensure I have proper permissions.',
                { client: interaction.client }
            );
            await interaction.editReply({ embeds: [embed] });
        }
    },

    formatAuditAction(action) {
        const actionMap = {
            'MEMBER_JOIN': 'Member Joined',
            'MEMBER_LEAVE': 'Member Left', 
            'MEMBER_UPDATE': 'Member Updated',
            'MEMBER_KICK': 'Member Kicked',
            'MEMBER_BAN_ADD': 'Member Banned',
            'MEMBER_BAN_REMOVE': 'Member Unbanned',
            'ROLE_CREATE': 'Role Created',
            'ROLE_DELETE': 'Role Deleted',
            'ROLE_UPDATE': 'Role Updated',
            'MEMBER_ROLE_UPDATE': 'Member Roles Changed',
            'CHANNEL_CREATE': 'Channel Created',
            'CHANNEL_DELETE': 'Channel Deleted',
            'CHANNEL_UPDATE': 'Channel Updated',
            'CHANNEL_OVERWRITE_CREATE': 'Permission Override Added',
            'CHANNEL_OVERWRITE_UPDATE': 'Permission Override Updated',
            'CHANNEL_OVERWRITE_DELETE': 'Permission Override Removed',
            'MESSAGE_DELETE': 'Message Deleted',
            'MESSAGE_BULK_DELETE': 'Messages Bulk Deleted',
            'MESSAGE_PIN': 'Message Pinned',
            'MESSAGE_UNPIN': 'Message Unpinned',
            'GUILD_UPDATE': 'Server Settings Updated'
        };
        
        return actionMap[action] || action.toString().replace(/_/g, ' ').toLowerCase();
    },

    formatAuditTarget(entry) {
        if (entry.targetType === 'USER') {
            return entry.target ? entry.target.tag : 'Unknown User';
        } else if (entry.targetType === 'ROLE') {
            return entry.target ? entry.target.name : 'Unknown Role';
        } else if (entry.targetType === 'CHANNEL') {
            return entry.target ? `#${entry.target.name}` : 'Unknown Channel';
        } else if (entry.targetType === 'GUILD') {
            return 'Server Settings';
        }
        return 'Unknown';
    },

    getActionEmoji(action) {
        const emojiMap = {
            'MEMBER_JOIN': '📥',
            'MEMBER_LEAVE': '📤',
            'MEMBER_UPDATE': '✏️',
            'MEMBER_KICK': '👢',
            'MEMBER_BAN_ADD': '🔨',
            'MEMBER_BAN_REMOVE': '🔓',
            'ROLE_CREATE': '🆕',
            'ROLE_DELETE': '🗑️',
            'ROLE_UPDATE': '✏️',
            'MEMBER_ROLE_UPDATE': '🏷️',
            'CHANNEL_CREATE': '📁',
            'CHANNEL_DELETE': '🗂️',
            'CHANNEL_UPDATE': '⚙️',
            'MESSAGE_DELETE': '❌',
            'MESSAGE_BULK_DELETE': '🧹',
            'GUILD_UPDATE': '🛠️'
        };
        
        return emojiMap[action] || '📋';
    },

    async generateReport(interaction, database) {
        await interaction.deferReply();

        try {
            const [quickScan, permissionAudit, botAudit, channelAudit] = await Promise.all([
                this.performQuickScan(interaction.guild),
                this.auditPermissions(interaction.guild),
                this.auditBots(interaction.guild),
                this.auditChannels(interaction.guild)
            ]);

            const embed = PremiumUI.createPremiumEmbed({
                title: `👑 Comprehensive Security Report`,
                description: PremiumUI.createGradientDescription('Complete server security analysis'),
                color: config.colors.primary
            });

            embed.addFields(
                {
                    name: `🛡️ Overall Security`,
                    value: `\`\`\`yaml\nSecurity Score: ${quickScan.securityScore}/100\nRating: ${this.getSecurityRating(quickScan.securityScore)}\nTotal Members: ${quickScan.memberCount}\`\`\``,
                    inline: false
                },
                {
                    name: `⭐ Permission Analysis`,
                    value: `\`\`\`yaml\nAdmin Roles: ${permissionAudit.adminRoles.length}\nDangerous Roles: ${permissionAudit.dangerousRoles.length}\nOverprivileged Bots: ${permissionAudit.botPermissions.length}\`\`\``,
                    inline: true
                },
                {
                    name: `✨ Bot Security`,
                    value: `\`\`\`yaml\nTotal Bots: ${botAudit.totalBots}\nAdmin Bots: ${botAudit.adminBots}\nUnverified: ${botAudit.unverifiedBots}\nRecent Additions: ${botAudit.recentBots}\`\`\``,
                    inline: true
                },
                {
                    name: `✧ Channel Security`,
                    value: `\`\`\`yaml\nTotal Channels: ${channelAudit.totalChannels}\nPublic Channels: ${channelAudit.publicChannels}\nEveryone Can Send: ${channelAudit.everyoneCanSend}\nVulnerable: ${channelAudit.vulnerableChannels.length}\`\`\``,
                    inline: false
                }
            );

            // Add recommendations
            const recommendations = this.generateRecommendations(quickScan, permissionAudit, botAudit, channelAudit);
            if (recommendations.length > 0) {
                embed.addFields({
                    name: `⚠️ Security Recommendations`,
                    value: recommendations.slice(0, 5).map((rec, index) => `${index + 1}. ${rec}`).join('\n'),
                    inline: false
                });
            }

            await interaction.editReply({ embeds: [embed] });

        } catch (error) {
            console.error('Error generating security report:', error);
            await interaction.editReply({
                content: '❌ Error generating security report. Please try again.'
            });
        }
    },

    generateRecommendations(quickScan, permissionAudit, botAudit, channelAudit) {
        const recommendations = [];

        if (quickScan.securityScore < 80) {
            recommendations.push('Consider reviewing overall server security settings');
        }

        if (permissionAudit.adminRoles.length > 3) {
            recommendations.push('Too many admin roles - consider consolidating');
        }

        if (botAudit.adminBots > 3) {
            recommendations.push('Review bot permissions - limit admin access');
        }

        if (channelAudit.everyoneCanSend > channelAudit.totalChannels * 0.5) {
            recommendations.push('Consider restricting message permissions in some channels');
        }

        if (quickScan.recentJoins > quickScan.memberCount * 0.1) {
            recommendations.push('High number of recent joins - monitor for potential raids');
        }

        return recommendations;
    },

    async setupMonitoring(interaction, database) {
        const logChannel = interaction.options.getChannel('log_channel');
        const memberTracking = interaction.options.getBoolean('member_tracking') ?? true;
        const permissionAlerts = interaction.options.getBoolean('permission_alerts') ?? true;
        const botAlerts = interaction.options.getBoolean('bot_alerts') ?? true;

        const monitorConfig = {
            enabled: true,
            logChannelId: logChannel.id,
            memberTracking,
            permissionAlerts,
            botAlerts,
            setupBy: interaction.user.id,
            setupAt: Date.now()
        };

        database.updateServerConfig(interaction.guild.id, { auditMonitoring: monitorConfig });

        const embed = PremiumUI.createSuccessEmbed(
            'Audit Monitoring Enabled',
            'Real-time security monitoring has been configured!'
        );

        embed.addFields(
            { name: `⭐ Log Channel`, value: `<#${logChannel.id}>`, inline: true },
            { name: `✨ Settings`, value: `\`\`\`yaml\nMember Tracking: ${memberTracking}\nPermission Alerts: ${permissionAlerts}\nBot Alerts: ${botAlerts}\`\`\``, inline: false }
        );

        await interaction.editReply({ embeds: [embed] });
    }
};