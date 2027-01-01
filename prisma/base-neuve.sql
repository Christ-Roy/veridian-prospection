-- Structure de la base de production, sans aucune donnée. GÉNÉRÉ par scripts/ops/structure-prod.py --ecrire.
-- jusqu'a : 0054_user_locale

CREATE TYPE public.tenant_status AS ENUM (
    'pending',
    'active',
    'suspended',
    'deleted'
);

CREATE TABLE public.accounts (
    id text NOT NULL,
    user_id uuid NOT NULL,
    type text NOT NULL,
    provider text NOT NULL,
    provider_account_id text NOT NULL,
    refresh_token text,
    access_token text,
    expires_at integer,
    token_type text,
    scope text,
    id_token text,
    session_state text
);

CREATE TABLE public.admins_plateforme (
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    acteur text NOT NULL,
    raison text,
    accorde_le timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.atlas_cles_api (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    nom text NOT NULL,
    prefixe text NOT NULL,
    empreinte text NOT NULL,
    cree_le timestamp with time zone DEFAULT now() NOT NULL,
    derniere_utilisation timestamp with time zone,
    revoquee_le timestamp with time zone
);

CREATE TABLE public.atlas_clients (
    tenant_id uuid NOT NULL,
    siren text NOT NULL,
    ajoute_par text NOT NULL,
    cree_le timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.atlas_dossiers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    parent_id uuid,
    nom text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);

CREATE TABLE public.atlas_envois (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    geste uuid NOT NULL,
    etape text NOT NULL,
    cible text NOT NULL,
    reference text NOT NULL,
    etat text NOT NULL,
    tracee boolean DEFAULT false NOT NULL,
    resultat jsonb,
    cree_le timestamp with time zone DEFAULT now() NOT NULL,
    maj_le timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.atlas_epingles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    siren text NOT NULL,
    nom text NOT NULL,
    note text,
    auteur text NOT NULL,
    via text DEFAULT 'interface'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.atlas_exports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    client text,
    canal text NOT NULL,
    format text NOT NULL,
    segment_id uuid,
    segment_version integer,
    extraction_id uuid,
    debut integer,
    lignes integer NOT NULL,
    cree_le timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.atlas_extractions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    segment_id uuid NOT NULL,
    segment_version integer NOT NULL,
    empreinte text NOT NULL,
    user_id uuid NOT NULL,
    client text,
    version_odh text NOT NULL,
    sirens text[] NOT NULL,
    total_segment integer NOT NULL,
    cree_le timestamp with time zone DEFAULT now() NOT NULL,
    expire_le timestamp with time zone NOT NULL
);

CREATE TABLE public.atlas_presence_ia (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    client_id text NOT NULL,
    client_nom text,
    premier_appel timestamp with time zone DEFAULT now() NOT NULL,
    dernier_appel timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.atlas_rapports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    segment_id uuid NOT NULL,
    titre text NOT NULL,
    texte text NOT NULL,
    auteur text NOT NULL,
    cree_le timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.atlas_scoring_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    segment_id uuid NOT NULL,
    numero integer NOT NULL,
    criteres jsonb NOT NULL,
    auteur text NOT NULL,
    via text DEFAULT 'interface'::text NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.atlas_segment_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    segment_id uuid NOT NULL,
    numero integer NOT NULL,
    filtre jsonb NOT NULL,
    auteur text NOT NULL,
    via text DEFAULT 'interface'::text NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.atlas_segments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    dossier_id uuid,
    parent_id uuid,
    nom text NOT NULL,
    colonnes jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);

CREATE TABLE public.atlas_ventes (
    tenant_id uuid NOT NULL,
    reference text NOT NULL,
    siren text NOT NULL,
    montant numeric(14,2) NOT NULL,
    date date,
    ajoute_par text NOT NULL,
    cree_le timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.client_errors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid,
    workspace_id uuid,
    user_id uuid,
    message text NOT NULL,
    stack text,
    url text,
    user_agent text,
    dedupe_key text NOT NULL,
    occurred_hour timestamp with time zone NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    count integer DEFAULT 1 NOT NULL
);

CREATE TABLE public.compteurs (
    cle text NOT NULL,
    fenetre timestamp with time zone NOT NULL,
    n integer NOT NULL
);

CREATE TABLE public.ia_fils (
    session_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    messages jsonb NOT NULL,
    cree_le timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    maj_le timestamp with time zone NOT NULL
);

CREATE TABLE public.session_delegations (
    session_id uuid NOT NULL,
    user_id uuid NOT NULL,
    hub_tenant_id uuid NOT NULL,
    poignee text NOT NULL,
    expire_le timestamp with time zone NOT NULL,
    cree_le timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.sessions (
    id text NOT NULL,
    session_token text NOT NULL,
    user_id uuid NOT NULL,
    expires timestamp with time zone NOT NULL
);

CREATE TABLE public.sessions_hub (
    sid uuid NOT NULL,
    hub_sid text,
    user_id uuid NOT NULL,
    cree_le timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    expire_le timestamp with time zone NOT NULL,
    revoquee_le timestamp with time zone,
    id_token text
);

CREATE TABLE public.sso_login_tokens (
    token_hash text NOT NULL,
    user_id uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    delegation text
);

CREATE TABLE public.tenants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    status public.tenant_status DEFAULT 'pending'::public.tenant_status,
    twenty_workspace_id uuid,
    twenty_subdomain text,
    twenty_user_email text,
    notifuse_workspace_slug text,
    notifuse_user_email text,
    notifuse_invitation_sent_at timestamp with time zone,
    metadata jsonb,
    provisioned_at timestamp with time zone,
    last_activity_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone,
    trial_ends_at timestamp with time zone,
    plan text DEFAULT 'freemium'::text,
    plan_source text DEFAULT 'stripe'::text,
    purge_eligible_at timestamp with time zone,
    last_touched_at timestamp with time zone,
    purged_at timestamp with time zone,
    prospection_login_token text,
    prospection_login_token_created_at timestamp with time zone,
    prospection_login_token_used_at timestamp with time zone,
    hub_tenant_id uuid,
    acces_avance boolean DEFAULT false NOT NULL
);

CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text,
    email text NOT NULL,
    email_verified timestamp with time zone,
    image text,
    mfa_enabled boolean DEFAULT false,
    supabase_user_id uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone,
    hub_user_id uuid,
    sessions_valid_after timestamp with time zone,
    atlas_admin boolean DEFAULT false NOT NULL,
    locale text
);

CREATE TABLE public.veridian_plan_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    plan text NOT NULL,
    plan_source text NOT NULL,
    previous_plan text,
    reason text,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_key text
);

CREATE TABLE public.verification_tokens (
    identifier text NOT NULL,
    token text NOT NULL,
    expires timestamp with time zone NOT NULL
);

CREATE TABLE public.workspace_members (
    workspace_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    visibility_scope text DEFAULT 'all'::text NOT NULL,
    deleted_at timestamp with time zone,
    frozen_at timestamp with time zone,
    CONSTRAINT workspace_members_visibility_scope_chk CHECK ((visibility_scope = ANY (ARRAY['all'::text, 'own'::text])))
);

CREATE TABLE public.workspaces (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    leads_limit integer,
    deleted_at timestamp with time zone,
    api_key_hash text,
    api_key_created_at timestamp with time zone,
    leads_credited integer DEFAULT 0 NOT NULL,
    leads_consumed integer DEFAULT 0 NOT NULL,
    display_mode text DEFAULT 'generic'::text NOT NULL,
    default_geo_filters jsonb,
    default_sector_filters jsonb,
    onboarding_completed_at timestamp with time zone,
    mail_provider text DEFAULT 'none'::text NOT NULL,
    gmail_connected_at timestamp with time zone,
    gmail_quota_per_day integer DEFAULT 250 NOT NULL,
    CONSTRAINT workspaces_gmail_quota_per_day_check CHECK (((gmail_quota_per_day >= 0) AND (gmail_quota_per_day <= 10000))),
    CONSTRAINT workspaces_mail_provider_check CHECK ((mail_provider = ANY (ARRAY['none'::text, 'gmail-via-hub'::text, 'microsoft-via-hub'::text])))
);

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_provider_provider_account_id_key UNIQUE (provider, provider_account_id);

ALTER TABLE ONLY public.admins_plateforme
    ADD CONSTRAINT admins_plateforme_pkey PRIMARY KEY (tenant_id, user_id);

ALTER TABLE ONLY public.atlas_cles_api
    ADD CONSTRAINT atlas_cles_api_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.atlas_clients
    ADD CONSTRAINT atlas_clients_pkey PRIMARY KEY (tenant_id, siren);

ALTER TABLE ONLY public.atlas_dossiers
    ADD CONSTRAINT atlas_dossiers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.atlas_envois
    ADD CONSTRAINT atlas_envois_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.atlas_epingles
    ADD CONSTRAINT atlas_epingles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.atlas_exports
    ADD CONSTRAINT atlas_exports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.atlas_extractions
    ADD CONSTRAINT atlas_extractions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.atlas_presence_ia
    ADD CONSTRAINT atlas_presence_ia_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.atlas_rapports
    ADD CONSTRAINT atlas_rapports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.atlas_scoring_versions
    ADD CONSTRAINT atlas_scoring_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.atlas_segment_versions
    ADD CONSTRAINT atlas_segment_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.atlas_segments
    ADD CONSTRAINT atlas_segments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.atlas_ventes
    ADD CONSTRAINT atlas_ventes_pkey PRIMARY KEY (tenant_id, reference);

ALTER TABLE ONLY public.client_errors
    ADD CONSTRAINT client_errors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.compteurs
    ADD CONSTRAINT compteurs_pkey PRIMARY KEY (cle, fenetre);

ALTER TABLE ONLY public.ia_fils
    ADD CONSTRAINT ia_fils_pkey PRIMARY KEY (session_id);

ALTER TABLE ONLY public.session_delegations
    ADD CONSTRAINT session_delegations_pkey PRIMARY KEY (session_id, hub_tenant_id);

ALTER TABLE ONLY public.sessions_hub
    ADD CONSTRAINT sessions_hub_pkey PRIMARY KEY (sid);

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_session_token_key UNIQUE (session_token);

ALTER TABLE ONLY public.sso_login_tokens
    ADD CONSTRAINT sso_login_tokens_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_slug_key UNIQUE (slug);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_supabase_user_id_key UNIQUE (supabase_user_id);

ALTER TABLE ONLY public.veridian_plan_history
    ADD CONSTRAINT veridian_plan_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.verification_tokens
    ADD CONSTRAINT verification_tokens_pkey PRIMARY KEY (identifier, token);

ALTER TABLE ONLY public.verification_tokens
    ADD CONSTRAINT verification_tokens_token_key UNIQUE (token);

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_pkey PRIMARY KEY (workspace_id, user_id);

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_tenant_id_slug_key UNIQUE (tenant_id, slug);

CREATE INDEX accounts_user_id_idx ON public.accounts USING btree (user_id);

CREATE UNIQUE INDEX atlas_cles_api_empreinte_key ON public.atlas_cles_api USING btree (empreinte);

CREATE INDEX atlas_cles_api_tenant_id_idx ON public.atlas_cles_api USING btree (tenant_id);

CREATE INDEX atlas_dossiers_tenant_id_deleted_at_idx ON public.atlas_dossiers USING btree (tenant_id, deleted_at);

CREATE INDEX atlas_envois_tenant_id_cible_cree_le_idx ON public.atlas_envois USING btree (tenant_id, cible, cree_le);

CREATE UNIQUE INDEX atlas_envois_tenant_id_geste_etape_key ON public.atlas_envois USING btree (tenant_id, geste, etape);

CREATE UNIQUE INDEX atlas_epingles_tenant_id_siren_key ON public.atlas_epingles USING btree (tenant_id, siren);

CREATE UNIQUE INDEX atlas_exports_extraction_id_debut_key ON public.atlas_exports USING btree (extraction_id, debut);

CREATE INDEX atlas_exports_tenant_id_canal_cree_le_idx ON public.atlas_exports USING btree (tenant_id, canal, cree_le);

CREATE INDEX atlas_extractions_tenant_id_segment_id_cree_le_idx ON public.atlas_extractions USING btree (tenant_id, segment_id, cree_le);

CREATE UNIQUE INDEX atlas_presence_ia_user_id_client_id_key ON public.atlas_presence_ia USING btree (user_id, client_id);

CREATE INDEX atlas_rapports_tenant_id_idx ON public.atlas_rapports USING btree (tenant_id, cree_le);

CREATE UNIQUE INDEX atlas_scoring_versions_segment_id_numero_key ON public.atlas_scoring_versions USING btree (segment_id, numero);

CREATE UNIQUE INDEX atlas_segment_versions_segment_id_numero_key ON public.atlas_segment_versions USING btree (segment_id, numero);

CREATE INDEX atlas_segments_tenant_id_deleted_at_idx ON public.atlas_segments USING btree (tenant_id, deleted_at);

CREATE INDEX atlas_ventes_tenant_id_siren_idx ON public.atlas_ventes USING btree (tenant_id, siren);

CREATE UNIQUE INDEX client_errors_dedupe_hour_key ON public.client_errors USING btree (dedupe_key, occurred_hour);

CREATE INDEX client_errors_occurred_at_idx ON public.client_errors USING btree (occurred_at DESC);

CREATE INDEX client_errors_tenant_id_occurred_at_idx ON public.client_errors USING btree (tenant_id, occurred_at DESC);

CREATE INDEX ia_fils_tenant_id_user_id_idx ON public.ia_fils USING btree (tenant_id, user_id);

CREATE INDEX session_delegations_user_id_idx ON public.session_delegations USING btree (user_id);

CREATE INDEX sessions_hub_hub_sid_idx ON public.sessions_hub USING btree (hub_sid);

CREATE INDEX sessions_hub_user_id_idx ON public.sessions_hub USING btree (user_id);

CREATE INDEX sessions_user_id_idx ON public.sessions USING btree (user_id);

CREATE INDEX sso_login_tokens_user_id_idx ON public.sso_login_tokens USING btree (user_id);

CREATE INDEX tenants_deleted_at_idx ON public.tenants USING btree (deleted_at);

CREATE UNIQUE INDEX tenants_hub_tenant_id_key ON public.tenants USING btree (hub_tenant_id);

CREATE INDEX tenants_prospection_login_token_idx ON public.tenants USING btree (prospection_login_token) WHERE (prospection_login_token IS NOT NULL);

CREATE INDEX tenants_purge_eligible_at_idx ON public.tenants USING btree (purge_eligible_at) WHERE (purge_eligible_at IS NOT NULL);

CREATE INDEX tenants_status_idx ON public.tenants USING btree (status);

CREATE INDEX tenants_user_id_idx ON public.tenants USING btree (user_id);

CREATE INDEX users_deleted_at_idx ON public.users USING btree (deleted_at);

CREATE UNIQUE INDEX users_hub_user_id_uniq ON public.users USING btree (hub_user_id) WHERE (hub_user_id IS NOT NULL);

CREATE UNIQUE INDEX veridian_plan_history_idempotency_key_key ON public.veridian_plan_history USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE INDEX veridian_plan_history_tenant_id_changed_at_idx ON public.veridian_plan_history USING btree (tenant_id, changed_at DESC);

CREATE INDEX workspace_members_frozen_at_idx ON public.workspace_members USING btree (frozen_at) WHERE (frozen_at IS NOT NULL);

CREATE INDEX workspace_members_user_id_idx ON public.workspace_members USING btree (user_id);

CREATE INDEX workspace_members_ws_deleted ON public.workspace_members USING btree (workspace_id, deleted_at);

CREATE UNIQUE INDEX workspaces_api_key_hash_unique ON public.workspaces USING btree (api_key_hash) WHERE (api_key_hash IS NOT NULL);

CREATE INDEX workspaces_mail_provider_idx ON public.workspaces USING btree (mail_provider) WHERE (mail_provider <> 'none'::text);

CREATE INDEX workspaces_tenant_deleted ON public.workspaces USING btree (tenant_id, deleted_at);

CREATE INDEX workspaces_tenant_id_idx ON public.workspaces USING btree (tenant_id);

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.admins_plateforme
    ADD CONSTRAINT admins_plateforme_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.admins_plateforme
    ADD CONSTRAINT admins_plateforme_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.atlas_cles_api
    ADD CONSTRAINT atlas_cles_api_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.atlas_cles_api
    ADD CONSTRAINT atlas_cles_api_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.atlas_dossiers
    ADD CONSTRAINT atlas_dossiers_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.atlas_dossiers(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.atlas_dossiers
    ADD CONSTRAINT atlas_dossiers_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.atlas_envois
    ADD CONSTRAINT atlas_envois_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.atlas_epingles
    ADD CONSTRAINT atlas_epingles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.atlas_exports
    ADD CONSTRAINT atlas_exports_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.atlas_extractions
    ADD CONSTRAINT atlas_extractions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.atlas_presence_ia
    ADD CONSTRAINT atlas_presence_ia_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.atlas_scoring_versions
    ADD CONSTRAINT atlas_scoring_versions_segment_id_fkey FOREIGN KEY (segment_id) REFERENCES public.atlas_segments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.atlas_segment_versions
    ADD CONSTRAINT atlas_segment_versions_segment_id_fkey FOREIGN KEY (segment_id) REFERENCES public.atlas_segments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.atlas_segments
    ADD CONSTRAINT atlas_segments_dossier_id_fkey FOREIGN KEY (dossier_id) REFERENCES public.atlas_dossiers(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.atlas_segments
    ADD CONSTRAINT atlas_segments_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.atlas_segments(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.atlas_segments
    ADD CONSTRAINT atlas_segments_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ia_fils
    ADD CONSTRAINT ia_fils_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.ia_fils
    ADD CONSTRAINT ia_fils_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.session_delegations
    ADD CONSTRAINT session_delegations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sessions_hub
    ADD CONSTRAINT sessions_hub_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sso_login_tokens
    ADD CONSTRAINT sso_login_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.veridian_plan_history
    ADD CONSTRAINT veridian_plan_history_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;
