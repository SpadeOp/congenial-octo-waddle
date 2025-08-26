const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const { checkPermissions } = require('../utils/permissions');
const PremiumUI = require('../utils/premiumUI');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('role')
        .setDescription('Role management commands')
        .addSubcommand(subcommand =>
            subcommand
                .setName('add')
                .setDescription('Add a role to a user')
                .addUserOption(option =>
                    option.setName('user')
                        .setDescription('User to add role to')
                        .setRequired(true))
                .addRoleOption(option =>
                    option.setName('role')
                        .setDescription('Role to add')
                        .setRequired(true)))
        .addSubcommand(subcommand =>
            subcommand
                .setName('remove')
                .setDescription('Remove a role from a user')
                .addUserOption(option =>
                    option.setName('user')
                        .setDescription('User to remove role from')
                        .setRequired(true))
                .addRoleOption(option =>
                    option.setName('role')
                        .setDescription('Role to remove')
                        .setRequired(true)))
        .addSubcommand(subcommand =>
            subcommand
                .setName('create')
                .setDescription('Create a new role')
                .addStringOption(option =>
                    option.setName('name')
                        .setDescription('Role name')
                        .setRequired(true))
                .addStringOption(option =>
                    option.setName('color')
                        .setDescription('Role color (hex code like #8A2BE2)'))
                .addBooleanOption(option =>
                    option.setName('mentionable')
                        .setDescription('Whether the role can be mentioned'))
                .addBooleanOption(option =>
                    option.setName('hoist')
                        .setDescription('Whether to display role separately')))
        .addSubcommand(subcommand =>
            subcommand
                .setName('delete')
                .setDescription('Delete a role')
                .addRoleOption(option =>
                    option.setName('role')
                        .setDescription('Role to delete')
                        .setRequired(true)))
        .addSubcommand(subcommand =>
            subcommand
                .setName('info')
                .setDescription('Get information about a role')
                .addRoleOption(option =>
                    option.setName('role')
                        .setDescription('Role to get info about')
                        .setRequired(true)))
        .addSubcommand(subcommand =>
            subcommand
                .setName('list')
                .setDescription('List all roles in the server')),

    async execute(interaction, client, database, logger) {
        // Prevent double execution by checking if already being processed
        const executionKey = `role_${interaction.id}`;
        if (this.processing && this.processing.has(executionKey)) {
            return;
        }
        
        // Initialize processing tracker if needed
        if (!this.processing) {
            this.processing = new Set();
        }
        this.processing.add(executionKey);
        
        // Immediately defer reply to prevent interaction expiry
        try {
            await interaction.deferReply();
        } catch (error) {
            console.error('Failed to defer reply:', error);
            this.processing.delete(executionKey);
            return; // Exit if we can't defer the interaction
        }
        
        try {
            const subcommand = interaction.options.getSubcommand();
            
            // Performance optimization: Object-based handler lookup for faster execution
            const handlers = {
                'add': () => this.handleAddRole(interaction, logger),
                'remove': () => this.handleRemoveRole(interaction, logger),
                'create': () => this.handleCreateRole(interaction, logger),
                'delete': () => this.handleDeleteRole(interaction, logger),
                'info': () => this.handleRoleInfo(interaction),
                'list': () => this.handleListRoles(interaction)
            };

            const handler = handlers[subcommand];
            if (handler) {
                try {
                    await handler();
                } catch (error) {
                    console.error(`Error in role ${subcommand}:`, error);
                    const errorEmbed = PremiumUI.createErrorEmbed(
                        'Role Management Error',
                        'Something went wrong with role management. Please try again!'
                    );
                    try {
                        if (interaction.deferred && !interaction.replied) {
                            await interaction.editReply({ embeds: [errorEmbed] });
                        } else if (!interaction.replied) {
                            await interaction.editReply({ embeds: [errorEmbed] });
                        }
                    } catch (replyError) {
                        console.error('Failed to send error reply:', replyError);
                    }
                }
            }
        } finally {
            // Always clean up the processing tracker
            this.processing.delete(executionKey);
        }
    },

    async handleAddRole(interaction, logger) {
        if (!checkPermissions(interaction.member, PermissionFlagsBits.ManageRoles)) {
            return interaction.editReply({ 
                content: '❌ You need Manage Roles permission to use this command!' 
            });
        }

        const user = interaction.options.getUser('user');
        const role = interaction.options.getRole('role');
        
        try {
            const member = await interaction.guild.members.fetch(user.id).catch(error => {
                if (error.code === 10007) {
                    throw new Error('USER_NOT_IN_SERVER');
                }
                throw error;
            });
            await member.roles.add(role);
            
            logger.logModerationAction(interaction.guild.id, {
                action: 'role_add',
                moderator: interaction.user,
                target: user,
                role: role
            });

            const embed = PremiumUI.createSuccessEmbed(
                'Role Assignment Complete',
                `✧ ${user.tag} has been granted the ${role} role!`
            ).addFields(
                { name: '👤 **User**', value: `${user.tag}\n\`${user.id}\``, inline: true },
                { name: '♔ **Role**', value: `${role.name}\n\`${role.id}\``, inline: true },
                { name: '✨ **Status**', value: `Successfully assigned\nActive immediately`, inline: true }
            );

            await interaction.editReply({ embeds: [embed] });
        } catch (error) {
            console.error('Error adding role:', error);
            
            let errorMessage = '❌ Failed to add role. Check bot permissions and role hierarchy.';
            if (error.message === 'USER_NOT_IN_SERVER') {
                errorMessage = '❌ This user is not in the server anymore!';
            }
            
            await interaction.editReply({ 
                content: errorMessage, 
                flags: 64 
            });
        }
    },

    async handleRemoveRole(interaction, logger) {
        if (!checkPermissions(interaction.member, PermissionFlagsBits.ManageRoles)) {
            return interaction.editReply({ 
                content: '❌ You need Manage Roles permission to use this command!', 
                flags: 64 
            });
        }

        const user = interaction.options.getUser('user');
        const role = interaction.options.getRole('role');
        
        try {
            const member = await interaction.guild.members.fetch(user.id).catch(error => {
                if (error.code === 10007) {
                    throw new Error('USER_NOT_IN_SERVER');
                }
                throw error;
            });
            await member.roles.remove(role);
            
            logger.logModerationAction(interaction.guild.id, {
                action: 'role_remove',
                moderator: interaction.user,
                target: user,
                role: role
            });

            const embed = PremiumUI.createSuccessEmbed(
                'Role Removal Complete',
                `✧ ${role} has been removed from ${user.tag}`
            ).addFields(
                { name: '👤 **User**', value: `${user.tag}\n\`${user.id}\``, inline: true },
                { name: '♔ **Role**', value: `${role.name}\n\`${role.id}\``, inline: true },
                { name: '✨ **Status**', value: `Successfully removed\nChanges applied`, inline: true }
            );

            await interaction.editReply({ embeds: [embed] });
        } catch (error) {
            console.error('Error removing role:', error);
            
            let errorMessage = '❌ Failed to remove role. Check bot permissions and role hierarchy.';
            if (error.message === 'USER_NOT_IN_SERVER') {
                errorMessage = '❌ This user is not in the server anymore!';
            }
            
            await interaction.editReply({ 
                content: errorMessage, 
                flags: 64 
            });
        }
    },

    async handleCreateRole(interaction, logger) {
        if (!checkPermissions(interaction.member, PermissionFlagsBits.ManageRoles)) {
            return interaction.editReply({ 
                content: '❌ You need Manage Roles permission to use this command!', 
                flags: 64 
            });
        }

        const name = interaction.options.getString('name');
        const color = interaction.options.getString('color') || '#8A2BE2';
        const mentionable = interaction.options.getBoolean('mentionable') || false;
        const hoist = interaction.options.getBoolean('hoist') || false;

        try {
            const role = await interaction.guild.roles.create({
                name: name,
                color: color,
                mentionable: mentionable,
                hoist: hoist,
                reason: `Role created by ${interaction.user.tag}`
            });
            
            logger.logModerationAction(interaction.guild.id, {
                action: 'role_create',
                moderator: interaction.user,
                role: role
            });

            const embed = PremiumUI.createSuccessEmbed(
                'Role Created Successfully',
                `✧ Role ${role} has been created and is ready for use!`
            ).addFields(
                { name: '♔ **Role Details**', value: `**Name:** ${role.name}\n**ID:** \`${role.id}\``, inline: true },
                { name: '🎨 **Styling**', value: `**Color:** ${color}\n**Hoisted:** ${hoist ? 'Yes' : 'No'}`, inline: true },
                { name: '🔔 **Settings**', value: `**Mentionable:** ${mentionable ? 'Yes' : 'No'}\n**Members:** 0`, inline: true }
            );

            await interaction.editReply({ embeds: [embed] });
        } catch (error) {
            console.error('Error creating role:', error);
            
            let errorMessage = '❌ Failed to create role. Check bot permissions.';
            
            // Handle specific Discord errors
            if (error.code === 50013) {
                errorMessage = '❌ Missing permissions to create roles.';
            } else if (error.message?.includes('name') || error.code === 50035) {
                errorMessage = `❌ A role named "${name}" already exists in this server.`;
            }
            
            if (interaction.deferred && !interaction.replied) {
                await interaction.editReply({ 
                    content: errorMessage, 
                    flags: 64 
                });
            }
        }
    },

    async handleDeleteRole(interaction, logger) {
        if (!checkPermissions(interaction.member, PermissionFlagsBits.ManageRoles)) {
            return interaction.editReply({ 
                content: '❌ You need Manage Roles permission to use this command!', 
                flags: 64 
            });
        }

        const role = interaction.options.getRole('role');

        try {
            const roleName = role.name;
            await role.delete(`Role deleted by ${interaction.user.tag}`);

            logger.logModerationAction(interaction.guild.id, {
                action: 'role_delete',
                moderator: interaction.user,
                role: { name: roleName, id: role.id }
            });

            const embed = PremiumUI.createSuccessEmbed(
                'Role Deletion Complete',
                `✧ Role **${roleName}** has been permanently deleted from the server!`
            ).addFields(
                { name: '🗑️ **Deleted Role**', value: `**Name:** ${roleName}\n**Action:** Permanently removed`, inline: true },
                { name: '✨ **Status**', value: `Successfully deleted\nAll assignments removed`, inline: true }
            );

            await interaction.editReply({ embeds: [embed] });
        } catch (error) {
            console.error('Error deleting role:', error);
            await interaction.editReply({ 
                content: '❌ Failed to delete role. Check bot permissions and role hierarchy.', 
                flags: 64 
            });
        }
    },

    async handleRoleInfo(interaction) {
        const role = interaction.options.getRole('role');
        const members = role.members.size;

        const embed = PremiumUI.createInfoEmbed(
            `Role Information - ${role.name}`,
            `✧ Complete details for the ${role} role`
        ).addFields(
            { name: '♔ **Role Details**', value: `**Name:** ${role.name}\n**ID:** \`${role.id}\`\n**Color:** ${role.hexColor}`, inline: true },
            { name: '👥 **Membership**', value: `**Members:** ${members.toLocaleString()}\n**Position:** ${role.position}\n**Hierarchy:** ${role.rawPosition}`, inline: true },
            { name: '⚙️ **Settings**', value: `**Mentionable:** ${role.mentionable ? '✓ Yes' : '✗ No'}\n**Hoisted:** ${role.hoist ? '✓ Yes' : '✗ No'}\n**Managed:** ${role.managed ? '✓ Yes' : '✗ No'}`, inline: true },
            { name: '📅 **Created**', value: `<t:${Math.floor(role.createdTimestamp / 1000)}:F>\n<t:${Math.floor(role.createdTimestamp / 1000)}:R>`, inline: false }
        );

        await interaction.editReply({ embeds: [embed] });
    },

    async handleListRoles(interaction) {
        const roles = interaction.guild.roles.cache
            .filter(role => role.name !== '@everyone')
            .sort((a, b) => b.position - a.position)
            .map(role => `${role} - ${role.members.size} members`)
            .slice(0, 20); // Limit to 20 roles

        const embed = PremiumUI.createInfoEmbed(
            `Server Roles - ${interaction.guild.name}`,
            roles.length > 0 ? `✧ Here are the server roles (showing top 20):\n\n${roles.join('\n')}` : '✧ No custom roles found in this server'
        ).setFooter({ 
            text: `♔ Total roles: ${(interaction.guild.roles.cache.size - 1).toLocaleString()} • Berlin`,
            iconURL: interaction.client.user.displayAvatarURL({ dynamic: true })
        });

        await interaction.editReply({ embeds: [embed] });
    }
};