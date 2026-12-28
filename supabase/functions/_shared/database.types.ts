export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      agent_file_versions: {
        Row: {
          actor: string
          content: string
          created_at: string
          file_id: string
          id: string
          path: string
          sha256: string
          user_id: string
          version: number
        }
        Insert: {
          actor: string
          content: string
          created_at?: string
          file_id: string
          id?: string
          path: string
          sha256: string
          user_id: string
          version: number
        }
        Update: {
          actor?: string
          content?: string
          created_at?: string
          file_id?: string
          id?: string
          path?: string
          sha256?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "agent_file_versions_file_id_fkey"
            columns: ["file_id"]
            isOneToOne: false
            referencedRelation: "agent_files"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_file_versions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_files: {
        Row: {
          actor: string
          archived_at: string | null
          content: string
          created_at: string
          id: string
          path: string
          sha256: string
          size_bytes: number
          updated_at: string
          user_id: string
          version: number
        }
        Insert: {
          actor?: string
          archived_at?: string | null
          content?: string
          created_at?: string
          id?: string
          path: string
          sha256?: string
          size_bytes?: number
          updated_at?: string
          user_id: string
          version?: number
        }
        Update: {
          actor?: string
          archived_at?: string | null
          content?: string
          created_at?: string
          id?: string
          path?: string
          sha256?: string
          size_bytes?: number
          updated_at?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "agent_files_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_sync_state: {
        Row: {
          last_conflicts: Json
          last_local_sync_at: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          last_conflicts?: Json
          last_local_sync_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          last_conflicts?: Json
          last_local_sync_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_sync_state_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_sync_tokens: {
        Row: {
          created_at: string
          id: string
          label: string
          last_used_at: string | null
          revoked_at: string | null
          token_hash: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          label?: string
          last_used_at?: string | null
          revoked_at?: string | null
          token_hash: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          label?: string
          last_used_at?: string | null
          revoked_at?: string | null
          token_hash?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_sync_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      app_admins: {
        Row: {
          added_at: string
          user_id: string
        }
        Insert: {
          added_at?: string
          user_id: string
        }
        Update: {
          added_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "app_admins_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      app_error_reports: {
        Row: {
          app_version: string | null
          created_at: string
          detail: Json | null
          fingerprint: string | null
          id: string
          kind: string
          message: string
          platform: string | null
          source: string
          user_id: string | null
        }
        Insert: {
          app_version?: string | null
          created_at?: string
          detail?: Json | null
          fingerprint?: string | null
          id?: string
          kind: string
          message: string
          platform?: string | null
          source: string
          user_id?: string | null
        }
        Update: {
          app_version?: string | null
          created_at?: string
          detail?: Json | null
          fingerprint?: string | null
          id?: string
          kind?: string
          message?: string
          platform?: string | null
          source?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "app_error_reports_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_files: {
        Row: {
          created_at: string
          id: string
          message_id: string | null
          mime_type: string
          no_handwriting: boolean
          original_filename: string
          size_bytes: number
          storage_path: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          message_id?: string | null
          mime_type: string
          no_handwriting?: boolean
          original_filename: string
          size_bytes: number
          storage_path: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          message_id?: string | null
          mime_type?: string
          no_handwriting?: boolean
          original_filename?: string
          size_bytes?: number
          storage_path?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_files_message_fk"
            columns: ["message_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "assistant_files_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_mcp_servers: {
        Row: {
          allowed_tools: string[] | null
          created_at: string
          enabled: boolean
          id: string
          label: string
          last_checked_at: string | null
          last_error: string | null
          name: string
          token_hint: string | null
          token_set_at: string | null
          tool_catalog: Json
          transport: string
          updated_at: string
          url: string
          user_id: string
        }
        Insert: {
          allowed_tools?: string[] | null
          created_at?: string
          enabled?: boolean
          id?: string
          label: string
          last_checked_at?: string | null
          last_error?: string | null
          name: string
          token_hint?: string | null
          token_set_at?: string | null
          tool_catalog?: Json
          transport?: string
          updated_at?: string
          url: string
          user_id: string
        }
        Update: {
          allowed_tools?: string[] | null
          created_at?: string
          enabled?: boolean
          id?: string
          label?: string
          last_checked_at?: string | null
          last_error?: string | null
          name?: string
          token_hint?: string | null
          token_set_at?: string | null
          tool_catalog?: Json
          transport?: string
          updated_at?: string
          url?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_mcp_servers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_memories: {
        Row: {
          body: string
          created_at: string
          id: string
          kind: string
          source: string
          source_message_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          kind?: string
          source?: string
          source_message_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          kind?: string
          source?: string
          source_message_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_memories_message_fk"
            columns: ["source_message_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "assistant_memories_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_messages: {
        Row: {
          canvas_artifact: Json | null
          capabilities: Json | null
          cards: Json
          citations: Json
          content: string
          context_refs: Json
          created_at: string
          error_message: string | null
          id: string
          intent: string
          outside_actor: string | null
          parent_id: string | null
          role: string
          status: string
          thread_id: string
          tool_calls: Json
          updated_at: string
          usage: Json | null
          user_id: string
        }
        Insert: {
          canvas_artifact?: Json | null
          capabilities?: Json | null
          cards?: Json
          citations?: Json
          content?: string
          context_refs?: Json
          created_at?: string
          error_message?: string | null
          id?: string
          intent?: string
          outside_actor?: string | null
          parent_id?: string | null
          role: string
          status?: string
          thread_id: string
          tool_calls?: Json
          updated_at?: string
          usage?: Json | null
          user_id: string
        }
        Update: {
          canvas_artifact?: Json | null
          capabilities?: Json | null
          cards?: Json
          citations?: Json
          content?: string
          context_refs?: Json
          created_at?: string
          error_message?: string | null
          id?: string
          intent?: string
          outside_actor?: string | null
          parent_id?: string | null
          role?: string
          status?: string
          thread_id?: string
          tool_calls?: Json
          updated_at?: string
          usage?: Json | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_messages_parent_fk"
            columns: ["parent_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "assistant_messages_parent_thread_fk"
            columns: ["parent_id", "thread_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id", "thread_id"]
          },
          {
            foreignKeyName: "assistant_messages_thread_fk"
            columns: ["thread_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_threads"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "assistant_messages_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_threads: {
        Row: {
          active_leaf_id: string | null
          aliases: Json
          archived_at: string | null
          capabilities: Json
          created_at: string
          folder: string | null
          id: string
          last_message_at: string
          llm_effort: string | null
          llm_model: string | null
          mcp_connection_id: string | null
          outside_client: string | null
          task_id: string | null
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          active_leaf_id?: string | null
          aliases?: Json
          archived_at?: string | null
          capabilities?: Json
          created_at?: string
          folder?: string | null
          id?: string
          last_message_at?: string
          llm_effort?: string | null
          llm_model?: string | null
          mcp_connection_id?: string | null
          outside_client?: string | null
          task_id?: string | null
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          active_leaf_id?: string | null
          aliases?: Json
          archived_at?: string | null
          capabilities?: Json
          created_at?: string
          folder?: string | null
          id?: string
          last_message_at?: string
          llm_effort?: string | null
          llm_model?: string | null
          mcp_connection_id?: string | null
          outside_client?: string | null
          task_id?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_threads_active_leaf_fk"
            columns: ["active_leaf_id", "id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id", "thread_id"]
          },
          {
            foreignKeyName: "assistant_threads_mcp_connection_fk"
            columns: ["mcp_connection_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mcp_connections"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "assistant_threads_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "assistant_threads_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_turn_relays: {
        Row: {
          answer_id: string
          created_at: string
          hops: number
          state: Json
          token: string
          updated_at: string
          user_id: string
        }
        Insert: {
          answer_id: string
          created_at?: string
          hops?: number
          state: Json
          token?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          answer_id?: string
          created_at?: string
          hops?: number
          state?: Json
          token?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_turn_relays_answer_fk"
            columns: ["answer_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "assistant_turn_relays_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      attachments: {
        Row: {
          category: string
          checkin_attachment_id: string | null
          content_sha256: string | null
          course_id: string | null
          created_at: string
          exam_id: string | null
          exam_kind: string | null
          file_role: string
          id: string
          kind: Database["public"]["Enums"]["attachment_kind"]
          mas_page_id: string | null
          mas_project_id: string | null
          mime_type: string | null
          mistake_id: string | null
          no_handwriting: boolean
          note: string | null
          origin: string
          page_count: number | null
          size_bytes: number | null
          starred_at: string | null
          storage_path: string | null
          structured_doc: Json | null
          task_id: string | null
          term: string | null
          title: string
          topic_id: string | null
          updated_at: string
          url: string | null
          user_id: string
        }
        Insert: {
          category?: string
          checkin_attachment_id?: string | null
          content_sha256?: string | null
          course_id?: string | null
          created_at?: string
          exam_id?: string | null
          exam_kind?: string | null
          file_role?: string
          id?: string
          kind: Database["public"]["Enums"]["attachment_kind"]
          mas_page_id?: string | null
          mas_project_id?: string | null
          mime_type?: string | null
          mistake_id?: string | null
          no_handwriting?: boolean
          note?: string | null
          origin?: string
          page_count?: number | null
          size_bytes?: number | null
          starred_at?: string | null
          storage_path?: string | null
          structured_doc?: Json | null
          task_id?: string | null
          term?: string | null
          title: string
          topic_id?: string | null
          updated_at?: string
          url?: string | null
          user_id: string
        }
        Update: {
          category?: string
          checkin_attachment_id?: string | null
          content_sha256?: string | null
          course_id?: string | null
          created_at?: string
          exam_id?: string | null
          exam_kind?: string | null
          file_role?: string
          id?: string
          kind?: Database["public"]["Enums"]["attachment_kind"]
          mas_page_id?: string | null
          mas_project_id?: string | null
          mime_type?: string | null
          mistake_id?: string | null
          no_handwriting?: boolean
          note?: string | null
          origin?: string
          page_count?: number | null
          size_bytes?: number | null
          starred_at?: string | null
          storage_path?: string | null
          structured_doc?: Json | null
          task_id?: string | null
          term?: string | null
          title?: string
          topic_id?: string | null
          updated_at?: string
          url?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attachments_checkin_attachment_fk"
            columns: ["checkin_attachment_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_log_attachments"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "attachments_course_fk"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "attachments_exam_fk"
            columns: ["exam_id", "user_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "attachments_mas_page_fk"
            columns: ["mas_page_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_project_pages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "attachments_mas_project_fk"
            columns: ["mas_project_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_projects"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "attachments_mistake_fk"
            columns: ["mistake_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topic_mistakes"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "attachments_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "attachments_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "attachments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_jobs: {
        Row: {
          attempts: number
          cancel_requested: boolean
          course_id: string | null
          created_at: string
          error: string | null
          finished_at: string | null
          id: string
          input: Json
          kind: string
          options: Json
          output_attachment_id: string | null
          output_log_path: string | null
          output_tex_path: string | null
          progress: Json | null
          result: Json | null
          source: string
          started_at: string | null
          status: string
          title: string
          topic_id: string | null
          updated_at: string
          user_id: string
          worker_id: string | null
        }
        Insert: {
          attempts?: number
          cancel_requested?: boolean
          course_id?: string | null
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          input?: Json
          kind: string
          options?: Json
          output_attachment_id?: string | null
          output_log_path?: string | null
          output_tex_path?: string | null
          progress?: Json | null
          result?: Json | null
          source?: string
          started_at?: string | null
          status?: string
          title: string
          topic_id?: string | null
          updated_at?: string
          user_id: string
          worker_id?: string | null
        }
        Update: {
          attempts?: number
          cancel_requested?: boolean
          course_id?: string | null
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          input?: Json
          kind?: string
          options?: Json
          output_attachment_id?: string | null
          output_log_path?: string | null
          output_tex_path?: string | null
          progress?: Json | null
          result?: Json | null
          source?: string
          started_at?: string | null
          status?: string
          title?: string
          topic_id?: string | null
          updated_at?: string
          user_id?: string
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "automation_jobs_course_fk"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "automation_jobs_output_attachment_id_fkey"
            columns: ["output_attachment_id"]
            isOneToOne: false
            referencedRelation: "attachments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_jobs_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "automation_jobs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_jobs_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "automation_workers"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_logs: {
        Row: {
          at: string
          created_at: string
          id: number
          job_id: string | null
          level: string
          message: string
          source: string
          user_id: string
          worker_id: string | null
        }
        Insert: {
          at?: string
          created_at?: string
          id?: never
          job_id?: string | null
          level: string
          message: string
          source: string
          user_id: string
          worker_id?: string | null
        }
        Update: {
          at?: string
          created_at?: string
          id?: never
          job_id?: string | null
          level?: string
          message?: string
          source?: string
          user_id?: string
          worker_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "automation_logs_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "automation_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_logs_worker_id_fkey"
            columns: ["worker_id"]
            isOneToOne: false
            referencedRelation: "automation_workers"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_settings: {
        Row: {
          exam_enabled: boolean
          exam_options: Json
          exam_prompt: string | null
          note_options: Json
          updated_at: string
          user_id: string
        }
        Insert: {
          exam_enabled?: boolean
          exam_options?: Json
          exam_prompt?: string | null
          note_options?: Json
          updated_at?: string
          user_id: string
        }
        Update: {
          exam_enabled?: boolean
          exam_options?: Json
          exam_prompt?: string | null
          note_options?: Json
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_settings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_workers: {
        Row: {
          call_count: number
          call_window_started_at: string | null
          created_at: string
          defaults: Json
          host: string | null
          id: string
          info: Json
          instance: string | null
          label: string
          last_seen_at: string | null
          revoked_at: string | null
          stopped_at: string | null
          token_hash: string
          user_id: string
        }
        Insert: {
          call_count?: number
          call_window_started_at?: string | null
          created_at?: string
          defaults?: Json
          host?: string | null
          id?: string
          info?: Json
          instance?: string | null
          label?: string
          last_seen_at?: string | null
          revoked_at?: string | null
          stopped_at?: string | null
          token_hash: string
          user_id: string
        }
        Update: {
          call_count?: number
          call_window_started_at?: string | null
          created_at?: string
          defaults?: Json
          host?: string | null
          id?: string
          info?: Json
          instance?: string | null
          label?: string
          last_seen_at?: string | null
          revoked_at?: string | null
          stopped_at?: string | null
          token_hash?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_workers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      card_reviews: {
        Row: {
          card_id: string
          difficulty: number
          duration_ms: number | null
          id: string
          prior: Json
          rating: number
          reviewed_at: string
          reviewed_on: string
          scheduled_days: number
          stability: number
          state: number
          state_before: number
          topic_id: string | null
          topic_pulled_from: string | null
          topic_pulled_to: string | null
          user_id: string
        }
        Insert: {
          card_id: string
          difficulty: number
          duration_ms?: number | null
          id?: string
          prior: Json
          rating: number
          reviewed_at?: string
          reviewed_on: string
          scheduled_days: number
          stability: number
          state: number
          state_before: number
          topic_id?: string | null
          topic_pulled_from?: string | null
          topic_pulled_to?: string | null
          user_id: string
        }
        Update: {
          card_id?: string
          difficulty?: number
          duration_ms?: number | null
          id?: string
          prior?: Json
          rating?: number
          reviewed_at?: string
          reviewed_on?: string
          scheduled_days?: number
          stability?: number
          state?: number
          state_before?: number
          topic_id?: string | null
          topic_pulled_from?: string | null
          topic_pulled_to?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_reviews_card_fk"
            columns: ["card_id", "user_id"]
            isOneToOne: false
            referencedRelation: "cards"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "card_reviews_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "card_reviews_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      card_versions: {
        Row: {
          actor: string
          back: string
          card_id: string
          card_type: string | null
          created_at: string
          extra: string | null
          front: string
          id: string
          user_id: string
        }
        Insert: {
          actor?: string
          back: string
          card_id: string
          card_type?: string | null
          created_at?: string
          extra?: string | null
          front: string
          id?: string
          user_id: string
        }
        Update: {
          actor?: string
          back?: string
          card_id?: string
          card_type?: string | null
          created_at?: string
          extra?: string | null
          front?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_versions_card_fk"
            columns: ["card_id", "user_id"]
            isOneToOne: false
            referencedRelation: "cards"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "card_versions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      cards: {
        Row: {
          attachment_id: string | null
          back: string
          card_type: string | null
          cloze_index: number | null
          course_id: string | null
          created_at: string
          difficulty: number
          due: string
          elapsed_days: number
          extra: string | null
          front: string
          group_id: string | null
          id: string
          image_masks: Json | null
          image_path: string | null
          kind: string
          lapses: number
          last_review: string | null
          learning_steps: number
          mask_index: number | null
          message_id: string | null
          mistake_id: string | null
          reps: number
          scheduled_days: number
          source: string
          source_key: string | null
          stability: number
          state: number
          status: string
          student_note: string | null
          topic_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          attachment_id?: string | null
          back?: string
          card_type?: string | null
          cloze_index?: number | null
          course_id?: string | null
          created_at?: string
          difficulty?: number
          due?: string
          elapsed_days?: number
          extra?: string | null
          front?: string
          group_id?: string | null
          id?: string
          image_masks?: Json | null
          image_path?: string | null
          kind?: string
          lapses?: number
          last_review?: string | null
          learning_steps?: number
          mask_index?: number | null
          message_id?: string | null
          mistake_id?: string | null
          reps?: number
          scheduled_days?: number
          source?: string
          source_key?: string | null
          stability?: number
          state?: number
          status?: string
          student_note?: string | null
          topic_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          attachment_id?: string | null
          back?: string
          card_type?: string | null
          cloze_index?: number | null
          course_id?: string | null
          created_at?: string
          difficulty?: number
          due?: string
          elapsed_days?: number
          extra?: string | null
          front?: string
          group_id?: string | null
          id?: string
          image_masks?: Json | null
          image_path?: string | null
          kind?: string
          lapses?: number
          last_review?: string | null
          learning_steps?: number
          mask_index?: number | null
          message_id?: string | null
          mistake_id?: string | null
          reps?: number
          scheduled_days?: number
          source?: string
          source_key?: string | null
          stability?: number
          state?: number
          status?: string
          student_note?: string | null
          topic_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cards_attachment_fk"
            columns: ["attachment_id", "user_id"]
            isOneToOne: false
            referencedRelation: "attachments"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "cards_course_fk"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "cards_message_fk"
            columns: ["message_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "cards_mistake_fk"
            columns: ["mistake_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topic_mistakes"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "cards_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "cards_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      change_events: {
        Row: {
          actor: string
          at: string
          card_ref: string | null
          id: number
          kind: string
          meta: Json
          row_refs: Json
          summary: string
          user_id: string
        }
        Insert: {
          actor: string
          at?: string
          card_ref?: string | null
          id?: never
          kind: string
          meta?: Json
          row_refs?: Json
          summary: string
          user_id: string
        }
        Update: {
          actor?: string
          at?: string
          card_ref?: string | null
          id?: never
          kind?: string
          meta?: Json
          row_refs?: Json
          summary?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "change_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      checkin_previews: {
        Row: {
          created_at: string
          daily_log_id: string
          extraction: Json
          llm_model: string
          preview: Json
          user_id: string
        }
        Insert: {
          created_at?: string
          daily_log_id: string
          extraction: Json
          llm_model: string
          preview: Json
          user_id: string
        }
        Update: {
          created_at?: string
          daily_log_id?: string
          extraction?: Json
          llm_model?: string
          preview?: Json
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "checkin_previews_log_fk"
            columns: ["daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "checkin_previews_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      class_session_exceptions: {
        Row: {
          cancelled: boolean
          created_at: string
          exception_date: string
          id: string
          note: string | null
          session_id: string
          user_id: string
        }
        Insert: {
          cancelled?: boolean
          created_at?: string
          exception_date: string
          id?: string
          note?: string | null
          session_id: string
          user_id: string
        }
        Update: {
          cancelled?: boolean
          created_at?: string
          exception_date?: string
          id?: string
          note?: string | null
          session_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "class_session_exceptions_session_fk"
            columns: ["session_id", "user_id"]
            isOneToOne: false
            referencedRelation: "class_sessions"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "class_session_exceptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      class_sessions: {
        Row: {
          attend: boolean
          course_id: string | null
          created_at: string
          end_time: string
          id: string
          is_lab: boolean
          kind: string
          location: string | null
          start_time: string
          title: string | null
          updated_at: string
          user_id: string
          valid_from: string | null
          valid_until: string | null
          weekday: number
        }
        Insert: {
          attend?: boolean
          course_id?: string | null
          created_at?: string
          end_time: string
          id?: string
          is_lab?: boolean
          kind?: string
          location?: string | null
          start_time: string
          title?: string | null
          updated_at?: string
          user_id: string
          valid_from?: string | null
          valid_until?: string | null
          weekday: number
        }
        Update: {
          attend?: boolean
          course_id?: string | null
          created_at?: string
          end_time?: string
          id?: string
          is_lab?: boolean
          kind?: string
          location?: string | null
          start_time?: string
          title?: string | null
          updated_at?: string
          user_id?: string
          valid_from?: string | null
          valid_until?: string | null
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "class_sessions_course_fk"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "class_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      claude_board_versions: {
        Row: {
          actor: string
          created_at: string
          id: string
          markdown: string
          sections: Json
          user_id: string
          version: number
        }
        Insert: {
          actor: string
          created_at?: string
          id?: string
          markdown: string
          sections?: Json
          user_id: string
          version: number
        }
        Update: {
          actor?: string
          created_at?: string
          id?: string
          markdown?: string
          sections?: Json
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "claude_board_versions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      claude_boards: {
        Row: {
          actor: string
          created_at: string
          markdown: string
          sections: Json
          updated_at: string
          user_id: string
          version: number
        }
        Insert: {
          actor?: string
          created_at?: string
          markdown?: string
          sections?: Json
          updated_at?: string
          user_id: string
          version?: number
        }
        Update: {
          actor?: string
          created_at?: string
          markdown?: string
          sections?: Json
          updated_at?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "claude_boards_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      course_rubric_versions: {
        Row: {
          actor: string
          course_id: string
          created_at: string
          id: string
          markdown: string
          user_id: string
          version: number
        }
        Insert: {
          actor?: string
          course_id: string
          created_at?: string
          id?: string
          markdown: string
          user_id: string
          version: number
        }
        Update: {
          actor?: string
          course_id?: string
          created_at?: string
          id?: string
          markdown?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "course_rubric_versions_course_fk"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "course_rubric_versions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      courses: {
        Row: {
          archived_at: string | null
          code: string | null
          color_hex: string | null
          created_at: string
          general_study: boolean
          id: string
          lms_course_id: number | null
          name: string
          rubric_md: string | null
          rubric_updated_at: string | null
          term_start_date: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          archived_at?: string | null
          code?: string | null
          color_hex?: string | null
          created_at?: string
          general_study?: boolean
          id?: string
          lms_course_id?: number | null
          name: string
          rubric_md?: string | null
          rubric_updated_at?: string | null
          term_start_date?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          archived_at?: string | null
          code?: string | null
          color_hex?: string | null
          created_at?: string
          general_study?: boolean
          id?: string
          lms_course_id?: number | null
          name?: string
          rubric_md?: string | null
          rubric_updated_at?: string | null
          term_start_date?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "courses_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_log_attachments: {
        Row: {
          created_at: string
          daily_log_id: string
          id: string
          mime_type: string
          original_filename: string
          size_bytes: number
          storage_path: string
          user_id: string
        }
        Insert: {
          created_at?: string
          daily_log_id: string
          id?: string
          mime_type: string
          original_filename: string
          size_bytes: number
          storage_path: string
          user_id: string
        }
        Update: {
          created_at?: string
          daily_log_id?: string
          id?: string
          mime_type?: string
          original_filename?: string
          size_bytes?: number
          storage_path?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_log_attachments_log_fk"
            columns: ["daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "daily_log_attachments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_log_exam_changes: {
        Row: {
          action: string
          created_at: string
          daily_log_id: string
          exam_id: string
          id: string
          previous: Json | null
          user_id: string
        }
        Insert: {
          action: string
          created_at?: string
          daily_log_id: string
          exam_id: string
          id?: string
          previous?: Json | null
          user_id: string
        }
        Update: {
          action?: string
          created_at?: string
          daily_log_id?: string
          exam_id?: string
          id?: string
          previous?: Json | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_log_exam_changes_log_fk"
            columns: ["daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "daily_log_exam_changes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_log_extras: {
        Row: {
          created_at: string
          daily_log_id: string
          id: string
          kind: string
          previous: Json | null
          target_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          daily_log_id: string
          id?: string
          kind: string
          previous?: Json | null
          target_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          daily_log_id?: string
          id?: string
          kind?: string
          previous?: Json | null
          target_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_log_extras_log_fk"
            columns: ["daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "daily_log_extras_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_log_focus_sessions: {
        Row: {
          created_at: string
          daily_log_id: string
          focus_session_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          daily_log_id: string
          focus_session_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          daily_log_id?: string
          focus_session_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_log_focus_sessions_log_fk"
            columns: ["daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "daily_log_focus_sessions_session_fk"
            columns: ["focus_session_id", "user_id"]
            isOneToOne: false
            referencedRelation: "focus_sessions"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "daily_log_focus_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_log_task_deletions: {
        Row: {
          created_at: string
          daily_log_id: string
          id: string
          reason: string | null
          snapshot: Json
          task_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          daily_log_id: string
          id?: string
          reason?: string | null
          snapshot: Json
          task_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          daily_log_id?: string
          id?: string
          reason?: string | null
          snapshot?: Json
          task_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_log_task_deletions_log_fk"
            columns: ["daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "daily_log_task_deletions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_log_task_updates: {
        Row: {
          confidence_level: number | null
          correct_count: number | null
          created_at: string
          daily_log_id: string
          id: string
          new_status: Database["public"]["Enums"]["task_status"]
          note: string | null
          previous_completed_at: string | null
          previous_completed_count: number | null
          previous_confidence_level: number | null
          previous_correct_count: number | null
          previous_due_date: string | null
          previous_fields: Json | null
          previous_score_passed: boolean | null
          previous_starts_on: string | null
          previous_status: Database["public"]["Enums"]["task_status"]
          problems_solved: number | null
          task_id: string
          user_id: string
        }
        Insert: {
          confidence_level?: number | null
          correct_count?: number | null
          created_at?: string
          daily_log_id: string
          id?: string
          new_status: Database["public"]["Enums"]["task_status"]
          note?: string | null
          previous_completed_at?: string | null
          previous_completed_count?: number | null
          previous_confidence_level?: number | null
          previous_correct_count?: number | null
          previous_due_date?: string | null
          previous_fields?: Json | null
          previous_score_passed?: boolean | null
          previous_starts_on?: string | null
          previous_status: Database["public"]["Enums"]["task_status"]
          problems_solved?: number | null
          task_id: string
          user_id: string
        }
        Update: {
          confidence_level?: number | null
          correct_count?: number | null
          created_at?: string
          daily_log_id?: string
          id?: string
          new_status?: Database["public"]["Enums"]["task_status"]
          note?: string | null
          previous_completed_at?: string | null
          previous_completed_count?: number | null
          previous_confidence_level?: number | null
          previous_correct_count?: number | null
          previous_due_date?: string | null
          previous_fields?: Json | null
          previous_score_passed?: boolean | null
          previous_starts_on?: string | null
          previous_status?: Database["public"]["Enums"]["task_status"]
          problems_solved?: number | null
          task_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_log_task_updates_log_fk"
            columns: ["daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "daily_log_task_updates_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "daily_log_task_updates_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_log_topic_updates: {
        Row: {
          created_at: string
          daily_log_id: string
          id: string
          previous_ease_factor: number
          previous_has_advanced_material: boolean
          previous_interval_days: number
          previous_last_reviewed_at: string | null
          previous_loop_preserved_steps: string[] | null
          previous_loop_skipped_steps: string[] | null
          previous_next_review_on: string | null
          previous_repetitions: number
          previous_review_suppressed_until: string | null
          topic_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          daily_log_id: string
          id?: string
          previous_ease_factor: number
          previous_has_advanced_material: boolean
          previous_interval_days: number
          previous_last_reviewed_at?: string | null
          previous_loop_preserved_steps?: string[] | null
          previous_loop_skipped_steps?: string[] | null
          previous_next_review_on?: string | null
          previous_repetitions: number
          previous_review_suppressed_until?: string | null
          topic_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          daily_log_id?: string
          id?: string
          previous_ease_factor?: number
          previous_has_advanced_material?: boolean
          previous_interval_days?: number
          previous_last_reviewed_at?: string | null
          previous_loop_preserved_steps?: string[] | null
          previous_loop_skipped_steps?: string[] | null
          previous_next_review_on?: string | null
          previous_repetitions?: number
          previous_review_suppressed_until?: string | null
          topic_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_log_topic_updates_log_fk"
            columns: ["daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "daily_log_topic_updates_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "daily_log_topic_updates_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_logs: {
        Row: {
          actor: string
          capacity_free_from: string | null
          capacity_free_until: string | null
          created_at: string
          error_message: string | null
          id: string
          llm_model: string | null
          log_date: string
          previous_blocked_weekdays: number[] | null
          processed_at: string | null
          raw_text: string
          result: Json | null
          reverted_at: string | null
          status: Database["public"]["Enums"]["processing_status"]
          summary: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          actor?: string
          capacity_free_from?: string | null
          capacity_free_until?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          llm_model?: string | null
          log_date: string
          previous_blocked_weekdays?: number[] | null
          processed_at?: string | null
          raw_text: string
          result?: Json | null
          reverted_at?: string | null
          status?: Database["public"]["Enums"]["processing_status"]
          summary?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          actor?: string
          capacity_free_from?: string | null
          capacity_free_until?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          llm_model?: string | null
          log_date?: string
          previous_blocked_weekdays?: number[] | null
          processed_at?: string | null
          raw_text?: string
          result?: Json | null
          reverted_at?: string | null
          status?: Database["public"]["Enums"]["processing_status"]
          summary?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      day_capacity_changes: {
        Row: {
          created_at: string
          daily_log_id: string | null
          day: string
          id: string
          kind: string
          minutes: number | null
          user_id: string
        }
        Insert: {
          created_at?: string
          daily_log_id?: string | null
          day: string
          id?: string
          kind: string
          minutes?: number | null
          user_id?: string
        }
        Update: {
          created_at?: string
          daily_log_id?: string | null
          day?: string
          id?: string
          kind?: string
          minutes?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "day_capacity_changes_daily_log_id_fkey"
            columns: ["daily_log_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "day_capacity_changes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      deleted_code_tombstones: {
        Row: {
          deleted_at: string
          hex8: string
          kind: string
          user_id: string
        }
        Insert: {
          deleted_at?: string
          hex8: string
          kind: string
          user_id: string
        }
        Update: {
          deleted_at?: string
          hex8?: string
          kind?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "deleted_code_tombstones_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      error_digests: {
        Row: {
          created_at: string
          notified_at: string | null
          payload: Json
          period_from: string
          period_to: string
          week_start: string
        }
        Insert: {
          created_at?: string
          notified_at?: string | null
          payload: Json
          period_from: string
          period_to: string
          week_start: string
        }
        Update: {
          created_at?: string
          notified_at?: string | null
          payload?: Json
          period_from?: string
          period_to?: string
          week_start?: string
        }
        Relationships: []
      }
      error_group_states: {
        Row: {
          fingerprint: string
          note: string | null
          resolved_at: string | null
          updated_at: string
        }
        Insert: {
          fingerprint: string
          note?: string | null
          resolved_at?: string | null
          updated_at?: string
        }
        Update: {
          fingerprint?: string
          note?: string | null
          resolved_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      exam_topics: {
        Row: {
          exam_id: string
          topic_id: string
          user_id: string
        }
        Insert: {
          exam_id: string
          topic_id: string
          user_id: string
        }
        Update: {
          exam_id?: string
          topic_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "exam_topics_exam_fk"
            columns: ["exam_id", "user_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "exam_topics_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "exam_topics_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      exams: {
        Row: {
          course_id: string
          created_at: string
          duration_minutes: number | null
          exam_date: string
          format: Json | null
          id: string
          kind: Database["public"]["Enums"]["exam_kind"]
          location: string | null
          outcome: number | null
          outcome_note: string | null
          point_table: Json | null
          reviewed_at: string | null
          start_time: string | null
          title: string
          updated_at: string
          user_id: string
          weight_percent: number | null
        }
        Insert: {
          course_id: string
          created_at?: string
          duration_minutes?: number | null
          exam_date: string
          format?: Json | null
          id?: string
          kind: Database["public"]["Enums"]["exam_kind"]
          location?: string | null
          outcome?: number | null
          outcome_note?: string | null
          point_table?: Json | null
          reviewed_at?: string | null
          start_time?: string | null
          title: string
          updated_at?: string
          user_id: string
          weight_percent?: number | null
        }
        Update: {
          course_id?: string
          created_at?: string
          duration_minutes?: number | null
          exam_date?: string
          format?: Json | null
          id?: string
          kind?: Database["public"]["Enums"]["exam_kind"]
          location?: string | null
          outcome?: number | null
          outcome_note?: string | null
          point_table?: Json | null
          reviewed_at?: string | null
          start_time?: string | null
          title?: string
          updated_at?: string
          user_id?: string
          weight_percent?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "exams_course_fk"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "exams_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      feedback: {
        Row: {
          created_at: string
          id: string
          message: string
          page: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          message: string
          page?: string | null
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          message?: string
          page?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "feedback_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      feynman_reviews: {
        Row: {
          actor: string
          attachment_ids: string[]
          closed_since_last: string[]
          coverage: number
          covered: Json
          created_at: string
          id: string
          message_id: string | null
          misconceptions: Json
          missing: Json
          next_step: string
          pre_question_check: Json | null
          still_missing: string[]
          task_id: string | null
          topic_id: string
          user_id: string
        }
        Insert: {
          actor?: string
          attachment_ids?: string[]
          closed_since_last?: string[]
          coverage: number
          covered?: Json
          created_at?: string
          id?: string
          message_id?: string | null
          misconceptions?: Json
          missing?: Json
          next_step?: string
          pre_question_check?: Json | null
          still_missing?: string[]
          task_id?: string | null
          topic_id: string
          user_id: string
        }
        Update: {
          actor?: string
          attachment_ids?: string[]
          closed_since_last?: string[]
          coverage?: number
          covered?: Json
          created_at?: string
          id?: string
          message_id?: string | null
          misconceptions?: Json
          missing?: Json
          next_step?: string
          pre_question_check?: Json | null
          still_missing?: string[]
          task_id?: string | null
          topic_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "feynman_reviews_message_fk"
            columns: ["message_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "feynman_reviews_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "feynman_reviews_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "feynman_reviews_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      file_texts: {
        Row: {
          body: string
          body_folded: string | null
          chars: number | null
          created_at: string
          method: string
          model: string | null
          pages: number | null
          pages_read: number | null
          sha256: string
          user_id: string
        }
        Insert: {
          body: string
          body_folded?: string | null
          chars?: number | null
          created_at?: string
          method: string
          model?: string | null
          pages?: number | null
          pages_read?: number | null
          sha256: string
          user_id: string
        }
        Update: {
          body?: string
          body_folded?: string | null
          chars?: number | null
          created_at?: string
          method?: string
          model?: string | null
          pages?: number | null
          pages_read?: number | null
          sha256?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "file_texts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      focus_sessions: {
        Row: {
          client_id: string
          course_id: string | null
          created_at: string
          ended_at: string
          id: string
          kind: string
          minutes: number
          origin: string
          started_at: string
          task_id: string | null
          topic_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          client_id: string
          course_id?: string | null
          created_at?: string
          ended_at: string
          id?: string
          kind: string
          minutes: number
          origin?: string
          started_at: string
          task_id?: string | null
          topic_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          client_id?: string
          course_id?: string | null
          created_at?: string
          ended_at?: string
          id?: string
          kind?: string
          minutes?: number
          origin?: string
          started_at?: string
          task_id?: string | null
          topic_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "focus_sessions_course_fk"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "focus_sessions_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "focus_sessions_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "focus_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      focus_timer_claim_attempts: {
        Row: {
          created_at: string
          id: number
          source_hash: string
          succeeded: boolean
        }
        Insert: {
          created_at?: string
          id?: never
          source_hash: string
          succeeded: boolean
        }
        Update: {
          created_at?: string
          id?: never
          source_hash?: string
          succeeded?: boolean
        }
        Relationships: []
      }
      focus_timer_links: {
        Row: {
          created_at: string
          device_id: string | null
          id: string
          label: string | null
          last_used_at: string | null
          revoked_at: string | null
          token_hash: string
          user_id: string
        }
        Insert: {
          created_at?: string
          device_id?: string | null
          id?: string
          label?: string | null
          last_used_at?: string | null
          revoked_at?: string | null
          token_hash: string
          user_id: string
        }
        Update: {
          created_at?: string
          device_id?: string | null
          id?: string
          label?: string | null
          last_used_at?: string | null
          revoked_at?: string | null
          token_hash?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "focus_timer_links_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      focus_timer_pairing_codes: {
        Row: {
          code_hash: string
          created_at: string
          expires_at: string
          id: string
          used_at: string | null
          user_id: string
        }
        Insert: {
          code_hash: string
          created_at?: string
          expires_at: string
          id?: string
          used_at?: string | null
          user_id: string
        }
        Update: {
          code_hash?: string
          created_at?: string
          expires_at?: string
          id?: string
          used_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "focus_timer_pairing_codes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      google_calendar_events: {
        Row: {
          google_event_id: string
          id: string
          payload_hash: string
          tekrar_key: string
          updated_at: string
          user_id: string
        }
        Insert: {
          google_event_id: string
          id?: string
          payload_hash: string
          tekrar_key: string
          updated_at?: string
          user_id: string
        }
        Update: {
          google_event_id?: string
          id?: string
          payload_hash?: string
          tekrar_key?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "google_calendar_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      google_calendar_links: {
        Row: {
          calendar_id: string | null
          calendar_name: string
          connected_at: string | null
          created_at: string
          dirty_at: string | null
          last_error: string | null
          last_sync_at: string | null
          oauth_code_verifier: string | null
          oauth_state_expires_at: string | null
          oauth_state_hash: string | null
          sync_schedule: boolean
          syncing_until: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          calendar_id?: string | null
          calendar_name?: string
          connected_at?: string | null
          created_at?: string
          dirty_at?: string | null
          last_error?: string | null
          last_sync_at?: string | null
          oauth_code_verifier?: string | null
          oauth_state_expires_at?: string | null
          oauth_state_hash?: string | null
          sync_schedule?: boolean
          syncing_until?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          calendar_id?: string | null
          calendar_name?: string
          connected_at?: string | null
          created_at?: string
          dirty_at?: string | null
          last_error?: string | null
          last_sync_at?: string | null
          oauth_code_verifier?: string | null
          oauth_state_expires_at?: string | null
          oauth_state_hash?: string | null
          sync_schedule?: boolean
          syncing_until?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "google_calendar_links_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      lms_events: {
        Row: {
          applied_task_ids: string[]
          attachment_ids: string[]
          body: string
          course_id: string | null
          created_at: string
          daily_log_id: string | null
          due_at: string | null
          external_id: string
          files: Json
          id: string
          kind: string
          lms_course_id: number
          posted_at: string | null
          proposal: Json
          revision: number
          status: string
          title: string
          triaged_at: string | null
          updated_at: string
          updated_at_lms: string
          url: string | null
          user_id: string
        }
        Insert: {
          applied_task_ids?: string[]
          attachment_ids?: string[]
          body?: string
          course_id?: string | null
          created_at?: string
          daily_log_id?: string | null
          due_at?: string | null
          external_id: string
          files?: Json
          id?: string
          kind: string
          lms_course_id: number
          posted_at?: string | null
          proposal?: Json
          revision?: number
          status?: string
          title: string
          triaged_at?: string | null
          updated_at?: string
          updated_at_lms: string
          url?: string | null
          user_id: string
        }
        Update: {
          applied_task_ids?: string[]
          attachment_ids?: string[]
          body?: string
          course_id?: string | null
          created_at?: string
          daily_log_id?: string | null
          due_at?: string | null
          external_id?: string
          files?: Json
          id?: string
          kind?: string
          lms_course_id?: number
          posted_at?: string | null
          proposal?: Json
          revision?: number
          status?: string
          title?: string
          triaged_at?: string | null
          updated_at?: string
          updated_at_lms?: string
          url?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lms_events_course_fk"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "lms_events_daily_log_id_fkey"
            columns: ["daily_log_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lms_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      lms_links: {
        Row: {
          connected_at: string | null
          courses: Json
          last_sync_at: string | null
          last_sync_error: string | null
          last_sync_found: number | null
          lms_fullname: string | null
          lms_user_id: number | null
          login_type: string | null
          show_attendance: boolean
          site_name: string | null
          site_url: string
          source: string
          token_hint: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          connected_at?: string | null
          courses?: Json
          last_sync_at?: string | null
          last_sync_error?: string | null
          last_sync_found?: number | null
          lms_fullname?: string | null
          lms_user_id?: number | null
          login_type?: string | null
          show_attendance?: boolean
          site_name?: string | null
          site_url: string
          source?: string
          token_hint?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          connected_at?: string | null
          courses?: Json
          last_sync_at?: string | null
          last_sync_error?: string | null
          last_sync_found?: number | null
          lms_fullname?: string | null
          lms_user_id?: number | null
          login_type?: string | null
          show_attendance?: boolean
          site_name?: string | null
          site_url?: string
          source?: string
          token_hint?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lms_links_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mas_day_plans: {
        Row: {
          carried: Json
          closed_at: string | null
          created_at: string
          day: string
          energy: number | null
          intention: string | null
          reflection: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          carried?: Json
          closed_at?: string | null
          created_at?: string
          day: string
          energy?: number | null
          intention?: string | null
          reflection?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          carried?: Json
          closed_at?: string | null
          created_at?: string
          day?: string
          energy?: number | null
          intention?: string | null
          reflection?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mas_day_plans_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mas_gmail_links: {
        Row: {
          client_hint: string | null
          client_set_at: string | null
          connected_at: string | null
          email: string | null
          last_scan_at: string | null
          last_scan_error: string | null
          last_scan_found: number | null
          oauth_code_verifier: string | null
          oauth_state_expires_at: string | null
          oauth_state_hash: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          client_hint?: string | null
          client_set_at?: string | null
          connected_at?: string | null
          email?: string | null
          last_scan_at?: string | null
          last_scan_error?: string | null
          last_scan_found?: number | null
          oauth_code_verifier?: string | null
          oauth_state_expires_at?: string | null
          oauth_state_hash?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          client_hint?: string | null
          client_set_at?: string | null
          connected_at?: string | null
          email?: string | null
          last_scan_at?: string | null
          last_scan_error?: string | null
          last_scan_found?: number | null
          oauth_code_verifier?: string | null
          oauth_state_expires_at?: string | null
          oauth_state_hash?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mas_gmail_links_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mas_inbox_radar: {
        Row: {
          ai_summary: string
          category: string
          converted_task_id: string | null
          created_at: string
          gmail_message_id: string
          gmail_thread_id: string
          id: string
          received_at: string
          sender: string
          snippet: string
          subject: string
          triage_status: string
          triaged_at: string | null
          user_id: string
        }
        Insert: {
          ai_summary: string
          category: string
          converted_task_id?: string | null
          created_at?: string
          gmail_message_id: string
          gmail_thread_id: string
          id?: string
          received_at: string
          sender: string
          snippet: string
          subject: string
          triage_status?: string
          triaged_at?: string | null
          user_id: string
        }
        Update: {
          ai_summary?: string
          category?: string
          converted_task_id?: string | null
          created_at?: string
          gmail_message_id?: string
          gmail_thread_id?: string
          id?: string
          received_at?: string
          sender?: string
          snippet?: string
          subject?: string
          triage_status?: string
          triaged_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mas_inbox_radar_converted_task_fk"
            columns: ["converted_task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_inbox_radar_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mas_monthly_goals: {
        Row: {
          created_at: string
          description: string | null
          id: string
          month_date: string
          project_id: string
          status: string
          strategy_note: string | null
          target_total_minutes: number
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          month_date: string
          project_id: string
          status?: string
          strategy_note?: string | null
          target_total_minutes?: number
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          month_date?: string
          project_id?: string
          status?: string
          strategy_note?: string | null
          target_total_minutes?: number
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mas_monthly_goals_project_fk"
            columns: ["project_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_projects"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_monthly_goals_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mas_project_links: {
        Row: {
          created_at: string
          id: string
          kind: string
          label: string
          position: number
          project_id: string
          url: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          kind?: string
          label: string
          position?: number
          project_id: string
          url: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          label?: string
          position?: number
          project_id?: string
          url?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mas_project_links_project_fk"
            columns: ["project_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_projects"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_project_links_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mas_project_pages: {
        Row: {
          body: string
          created_at: string
          id: string
          position: number
          project_id: string
          status: string
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          body?: string
          created_at?: string
          id?: string
          position?: number
          project_id: string
          status?: string
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          position?: number
          project_id?: string
          status?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mas_project_pages_project_fk"
            columns: ["project_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_projects"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_project_pages_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mas_projects: {
        Row: {
          anchor_last: string | null
          anchor_next: string | null
          anchor_updated_at: string | null
          color: string | null
          created_at: string
          id: string
          paused_until: string | null
          scratchpad: string
          status: string
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          anchor_last?: string | null
          anchor_next?: string | null
          anchor_updated_at?: string | null
          color?: string | null
          created_at?: string
          id?: string
          paused_until?: string | null
          scratchpad?: string
          status?: string
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          anchor_last?: string | null
          anchor_next?: string | null
          anchor_updated_at?: string | null
          color?: string | null
          created_at?: string
          id?: string
          paused_until?: string | null
          scratchpad?: string
          status?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mas_projects_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mas_routines: {
        Row: {
          active: boolean
          checklist: Json
          consumes_capacity: boolean
          created_at: string
          ends_on: string | null
          estimated_minutes: number
          id: string
          note: string | null
          priority: number
          project_id: string | null
          start_time: string | null
          starts_on: string
          title: string
          updated_at: string
          user_id: string
          weekdays: number[]
        }
        Insert: {
          active?: boolean
          checklist?: Json
          consumes_capacity: boolean
          created_at?: string
          ends_on?: string | null
          estimated_minutes?: number
          id?: string
          note?: string | null
          priority?: number
          project_id?: string | null
          start_time?: string | null
          starts_on: string
          title: string
          updated_at?: string
          user_id: string
          weekdays: number[]
        }
        Update: {
          active?: boolean
          checklist?: Json
          consumes_capacity?: boolean
          created_at?: string
          ends_on?: string | null
          estimated_minutes?: number
          id?: string
          note?: string | null
          priority?: number
          project_id?: string | null
          start_time?: string | null
          starts_on?: string
          title?: string
          updated_at?: string
          user_id?: string
          weekdays?: number[]
        }
        Relationships: [
          {
            foreignKeyName: "mas_routines_project_fk"
            columns: ["project_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_projects"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_routines_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mas_tasks: {
        Row: {
          checklist: Json
          completed_at: string | null
          consumes_capacity: boolean
          created_at: string
          due_date: string | null
          estimated_minutes: number
          id: string
          milestone_id: string | null
          note: string | null
          page_id: string | null
          priority: number
          project_id: string | null
          routine_date: string | null
          routine_id: string | null
          scheduled_date: string | null
          source_kind: string
          source_radar_id: string | null
          start_time: string | null
          status: string
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          checklist?: Json
          completed_at?: string | null
          consumes_capacity: boolean
          created_at?: string
          due_date?: string | null
          estimated_minutes?: number
          id?: string
          milestone_id?: string | null
          note?: string | null
          page_id?: string | null
          priority?: number
          project_id?: string | null
          routine_date?: string | null
          routine_id?: string | null
          scheduled_date?: string | null
          source_kind?: string
          source_radar_id?: string | null
          start_time?: string | null
          status?: string
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          checklist?: Json
          completed_at?: string | null
          consumes_capacity?: boolean
          created_at?: string
          due_date?: string | null
          estimated_minutes?: number
          id?: string
          milestone_id?: string | null
          note?: string | null
          page_id?: string | null
          priority?: number
          project_id?: string | null
          routine_date?: string | null
          routine_id?: string | null
          scheduled_date?: string | null
          source_kind?: string
          source_radar_id?: string | null
          start_time?: string | null
          status?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mas_tasks_milestone_fk"
            columns: ["milestone_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_weekly_milestones"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_tasks_page_fk"
            columns: ["page_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_project_pages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_tasks_project_fk"
            columns: ["project_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_projects"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_tasks_routine_fk"
            columns: ["routine_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_routines"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_tasks_source_radar_fk"
            columns: ["source_radar_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_inbox_radar"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_tasks_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mas_undo_batches: {
        Row: {
          actor: string
          created_at: string
          id: string
          label: string
          reverted_at: string | null
          snapshot: Json
          tool_name: string
          user_id: string
        }
        Insert: {
          actor?: string
          created_at?: string
          id?: string
          label: string
          reverted_at?: string | null
          snapshot: Json
          tool_name: string
          user_id: string
        }
        Update: {
          actor?: string
          created_at?: string
          id?: string
          label?: string
          reverted_at?: string | null
          snapshot?: Json
          tool_name?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mas_undo_batches_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mas_weekly_milestones: {
        Row: {
          allocated_minutes: number
          created_at: string
          exam_summary: string | null
          focus_note: string | null
          id: string
          is_exam_week: boolean
          monthly_goal_id: string
          status: string
          title: string
          updated_at: string
          user_id: string
          week_end: string
          week_number: number
          week_start: string
          weight_percent: number
        }
        Insert: {
          allocated_minutes: number
          created_at?: string
          exam_summary?: string | null
          focus_note?: string | null
          id?: string
          is_exam_week?: boolean
          monthly_goal_id: string
          status?: string
          title: string
          updated_at?: string
          user_id: string
          week_end: string
          week_number: number
          week_start: string
          weight_percent: number
        }
        Update: {
          allocated_minutes?: number
          created_at?: string
          exam_summary?: string | null
          focus_note?: string | null
          id?: string
          is_exam_week?: boolean
          monthly_goal_id?: string
          status?: string
          title?: string
          updated_at?: string
          user_id?: string
          week_end?: string
          week_number?: number
          week_start?: string
          weight_percent?: number
        }
        Relationships: [
          {
            foreignKeyName: "mas_weekly_milestones_goal_fk"
            columns: ["monthly_goal_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_monthly_goals"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_weekly_milestones_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mas_work_sessions: {
        Row: {
          created_at: string
          ended_at: string | null
          id: string
          minutes: number | null
          project_id: string | null
          started_at: string
          task_id: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          ended_at?: string | null
          id?: string
          minutes?: number | null
          project_id?: string | null
          started_at?: string
          task_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          ended_at?: string | null
          id?: string
          minutes?: number | null
          project_id?: string | null
          started_at?: string
          task_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mas_work_sessions_project_fk"
            columns: ["project_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_projects"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_work_sessions_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mas_work_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_connections: {
        Row: {
          can_write: boolean
          client_id: string
          client_name: string
          client_version: string | null
          created_at: string
          id: string
          kind: string
          label: string | null
          last_seen_at: string
          record_thread_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          can_write?: boolean
          client_id: string
          client_name?: string
          client_version?: string | null
          created_at?: string
          id?: string
          kind?: string
          label?: string | null
          last_seen_at?: string
          record_thread_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          can_write?: boolean
          client_id?: string
          client_name?: string
          client_version?: string | null
          created_at?: string
          id?: string
          kind?: string
          label?: string | null
          last_seen_at?: string
          record_thread_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_connections_record_thread_fk"
            columns: ["record_thread_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_threads"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mcp_connections_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_handoffs: {
        Row: {
          claimed_at: string | null
          claimed_by_label: string | null
          code: string
          connection_id: string | null
          created_at: string
          done_at: string | null
          done_summary: string | null
          expires_at: string | null
          id: string
          needs: string | null
          refs: Json
          request: string
          session_id: string | null
          status: string
          thread_id: string
          user_id: string
        }
        Insert: {
          claimed_at?: string | null
          claimed_by_label?: string | null
          code: string
          connection_id?: string | null
          created_at?: string
          done_at?: string | null
          done_summary?: string | null
          expires_at?: string | null
          id?: string
          needs?: string | null
          refs?: Json
          request: string
          session_id?: string | null
          status?: string
          thread_id: string
          user_id: string
        }
        Update: {
          claimed_at?: string | null
          claimed_by_label?: string | null
          code?: string
          connection_id?: string | null
          created_at?: string
          done_at?: string | null
          done_summary?: string | null
          expires_at?: string | null
          id?: string
          needs?: string | null
          refs?: Json
          request?: string
          session_id?: string | null
          status?: string
          thread_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_handoffs_connection_fk"
            columns: ["connection_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mcp_connections"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mcp_handoffs_session_fk"
            columns: ["session_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mcp_sessions"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mcp_handoffs_thread_fk"
            columns: ["thread_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_threads"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mcp_handoffs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_idempotency_keys: {
        Row: {
          created_at: string
          is_error: boolean
          request_id: string
          result_text: string
          structured_content: Json | null
          tool_name: string
          user_id: string
        }
        Insert: {
          created_at?: string
          is_error?: boolean
          request_id: string
          result_text: string
          structured_content?: Json | null
          tool_name: string
          user_id: string
        }
        Update: {
          created_at?: string
          is_error?: boolean
          request_id?: string
          result_text?: string
          structured_content?: Json | null
          tool_name?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_idempotency_keys_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_last_sessions: {
        Row: {
          last_at: string
          last_kind: string
          last_label: string | null
          last_session_id: string | null
          prev_at: string | null
          prev_kind: string | null
          prev_label: string | null
          prev_session_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          last_at: string
          last_kind: string
          last_label?: string | null
          last_session_id?: string | null
          prev_at?: string | null
          prev_kind?: string | null
          prev_label?: string | null
          prev_session_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          last_at?: string
          last_kind?: string
          last_label?: string | null
          last_session_id?: string | null
          prev_at?: string | null
          prev_kind?: string | null
          prev_label?: string | null
          prev_session_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_last_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_live_events: {
        Row: {
          call_id: string | null
          canvas: string | null
          card_count: number
          client: string
          connection_id: string | null
          created_at: string
          detail: string | null
          duration_ms: number | null
          id: number
          invalidate: string[]
          label: string
          message_id: string | null
          pinned_at: string | null
          read_at: string | null
          session_id: string | null
          status: string
          thread_id: string | null
          tool: string | null
          user_id: string
        }
        Insert: {
          call_id?: string | null
          canvas?: string | null
          card_count?: number
          client: string
          connection_id?: string | null
          created_at?: string
          detail?: string | null
          duration_ms?: number | null
          id?: never
          invalidate?: string[]
          label: string
          message_id?: string | null
          pinned_at?: string | null
          read_at?: string | null
          session_id?: string | null
          status?: string
          thread_id?: string | null
          tool?: string | null
          user_id: string
        }
        Update: {
          call_id?: string | null
          canvas?: string | null
          card_count?: number
          client?: string
          connection_id?: string | null
          created_at?: string
          detail?: string | null
          duration_ms?: number | null
          id?: never
          invalidate?: string[]
          label?: string
          message_id?: string | null
          pinned_at?: string | null
          read_at?: string | null
          session_id?: string | null
          status?: string
          thread_id?: string | null
          tool?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_live_events_thread_fk"
            columns: ["thread_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_threads"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mcp_live_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_sessions: {
        Row: {
          actor_kind: string
          actor_label: string | null
          begun_at: string | null
          connection_id: string
          created_at: string
          id: string
          last_seen_at: string
          lock_until: string | null
          protocol_version: string
          thread_id: string | null
          user_id: string
        }
        Insert: {
          actor_kind?: string
          actor_label?: string | null
          begun_at?: string | null
          connection_id: string
          created_at?: string
          id?: string
          last_seen_at?: string
          lock_until?: string | null
          protocol_version: string
          thread_id?: string | null
          user_id: string
        }
        Update: {
          actor_kind?: string
          actor_label?: string | null
          begun_at?: string | null
          connection_id?: string
          created_at?: string
          id?: string
          last_seen_at?: string
          lock_until?: string | null
          protocol_version?: string
          thread_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_sessions_connection_fk"
            columns: ["connection_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mcp_connections"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mcp_sessions_thread_fk"
            columns: ["thread_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_threads"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mcp_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mistake_evidences: {
        Row: {
          attempt_id: string | null
          created_at: string
          happened_on: string
          id: string
          mistake_id: string
          note: string
          task_id: string | null
          user_id: string
        }
        Insert: {
          attempt_id?: string | null
          created_at?: string
          happened_on?: string
          id?: string
          mistake_id: string
          note: string
          task_id?: string | null
          user_id: string
        }
        Update: {
          attempt_id?: string | null
          created_at?: string
          happened_on?: string
          id?: string
          mistake_id?: string
          note?: string
          task_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mistake_evidences_attempt_fk"
            columns: ["attempt_id", "user_id"]
            isOneToOne: false
            referencedRelation: "study_attempts"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mistake_evidences_mistake_fk"
            columns: ["mistake_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topic_mistakes"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mistake_evidences_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "mistake_evidences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      note_links: {
        Row: {
          alias: string | null
          created_at: string
          embed: boolean
          heading: string | null
          id: string
          position: number
          source_note_id: string
          target_course_id: string | null
          target_exam_id: string | null
          target_file_id: string | null
          target_key: string | null
          target_kind: string
          target_mistake_id: string | null
          target_note_id: string | null
          target_task_id: string | null
          target_text: string
          target_topic_id: string | null
          user_id: string
        }
        Insert: {
          alias?: string | null
          created_at?: string
          embed?: boolean
          heading?: string | null
          id?: string
          position: number
          source_note_id: string
          target_course_id?: string | null
          target_exam_id?: string | null
          target_file_id?: string | null
          target_key?: string | null
          target_kind: string
          target_mistake_id?: string | null
          target_note_id?: string | null
          target_task_id?: string | null
          target_text: string
          target_topic_id?: string | null
          user_id: string
        }
        Update: {
          alias?: string | null
          created_at?: string
          embed?: boolean
          heading?: string | null
          id?: string
          position?: number
          source_note_id?: string
          target_course_id?: string | null
          target_exam_id?: string | null
          target_file_id?: string | null
          target_key?: string | null
          target_kind?: string
          target_mistake_id?: string | null
          target_note_id?: string | null
          target_task_id?: string | null
          target_text?: string
          target_topic_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_links_course_fk"
            columns: ["target_course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "note_links_exam_fk"
            columns: ["target_exam_id", "user_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "note_links_file_fk"
            columns: ["target_file_id", "user_id"]
            isOneToOne: false
            referencedRelation: "attachments"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "note_links_mistake_fk"
            columns: ["target_mistake_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topic_mistakes"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "note_links_note_fk"
            columns: ["target_note_id", "user_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "note_links_source_fk"
            columns: ["source_note_id", "user_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "note_links_task_fk"
            columns: ["target_task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "note_links_topic_fk"
            columns: ["target_topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "note_links_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      note_snapshots: {
        Row: {
          body: string
          created_at: string
          id: string
          note_id: string
          reason: string
          title: string
          user_id: string
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          note_id: string
          reason?: string
          title: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          note_id?: string
          reason?: string
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_snapshots_note_fk"
            columns: ["note_id", "user_id"]
            isOneToOne: false
            referencedRelation: "notes"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "note_snapshots_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      note_templates: {
        Row: {
          body: string
          created_at: string
          description: string
          id: string
          kind: string
          name: string
          properties: Json
          tags: string[]
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          body?: string
          created_at?: string
          description?: string
          id?: string
          kind?: string
          name: string
          properties?: Json
          tags?: string[]
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          description?: string
          id?: string
          kind?: string
          name?: string
          properties?: Json
          tags?: string[]
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_templates_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      note_views: {
        Row: {
          config: Json
          created_at: string
          id: string
          layout: string
          name: string
          position: number
          updated_at: string
          user_id: string
        }
        Insert: {
          config?: Json
          created_at?: string
          id?: string
          layout?: string
          name: string
          position?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          config?: Json
          created_at?: string
          id?: string
          layout?: string
          name?: string
          position?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "note_views_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notes: {
        Row: {
          archived_at: string | null
          body: string
          course_id: string | null
          created_at: string
          daily_date: string | null
          id: string
          kind: string
          link_key: string | null
          mas_page_id: string | null
          mas_project_id: string | null
          origin: string
          properties: Json
          source_message_id: string | null
          starred_at: string | null
          tags: string[]
          task_id: string | null
          title: string
          topic_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          archived_at?: string | null
          body?: string
          course_id?: string | null
          created_at?: string
          daily_date?: string | null
          id?: string
          kind?: string
          link_key?: string | null
          mas_page_id?: string | null
          mas_project_id?: string | null
          origin?: string
          properties?: Json
          source_message_id?: string | null
          starred_at?: string | null
          tags?: string[]
          task_id?: string | null
          title: string
          topic_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          archived_at?: string | null
          body?: string
          course_id?: string | null
          created_at?: string
          daily_date?: string | null
          id?: string
          kind?: string
          link_key?: string | null
          mas_page_id?: string | null
          mas_project_id?: string | null
          origin?: string
          properties?: Json
          source_message_id?: string | null
          starred_at?: string | null
          tags?: string[]
          task_id?: string | null
          title?: string
          topic_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notes_course_fk"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "notes_mas_page_fk"
            columns: ["mas_page_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_project_pages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "notes_mas_project_fk"
            columns: ["mas_project_id", "user_id"]
            isOneToOne: false
            referencedRelation: "mas_projects"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "notes_source_message_fk"
            columns: ["source_message_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "notes_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "notes_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "notes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      past_exam_papers: {
        Row: {
          analyzed_at: string | null
          attachment_id: string
          created_at: string
          error: string | null
          exam_kind: string | null
          exam_year: number | null
          label: string | null
          method: string | null
          model: string | null
          pages: number | null
          question_count: number
          started_at: string | null
          status: string
          term: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          analyzed_at?: string | null
          attachment_id: string
          created_at?: string
          error?: string | null
          exam_kind?: string | null
          exam_year?: number | null
          label?: string | null
          method?: string | null
          model?: string | null
          pages?: number | null
          question_count?: number
          started_at?: string | null
          status?: string
          term?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          analyzed_at?: string | null
          attachment_id?: string
          created_at?: string
          error?: string | null
          exam_kind?: string | null
          exam_year?: number | null
          label?: string | null
          method?: string | null
          model?: string | null
          pages?: number | null
          question_count?: number
          started_at?: string | null
          status?: string
          term?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "past_exam_papers_attachment_fk"
            columns: ["attachment_id", "user_id"]
            isOneToOne: true
            referencedRelation: "attachments"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "past_exam_papers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      past_exam_questions: {
        Row: {
          attachment_id: string
          body: string
          concepts: string[]
          created_at: string
          id: string
          kind: string
          number: string
          page: number | null
          pattern_id: string | null
          points: number | null
          position: number
          summary: string | null
          topic_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          attachment_id: string
          body: string
          concepts?: string[]
          created_at?: string
          id?: string
          kind?: string
          number: string
          page?: number | null
          pattern_id?: string | null
          points?: number | null
          position: number
          summary?: string | null
          topic_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          attachment_id?: string
          body?: string
          concepts?: string[]
          created_at?: string
          id?: string
          kind?: string
          number?: string
          page?: number | null
          pattern_id?: string | null
          points?: number | null
          position?: number
          summary?: string | null
          topic_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "past_exam_questions_paper_fk"
            columns: ["attachment_id", "user_id"]
            isOneToOne: false
            referencedRelation: "past_exam_papers"
            referencedColumns: ["attachment_id", "user_id"]
          },
          {
            foreignKeyName: "past_exam_questions_pattern_fk"
            columns: ["pattern_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topic_patterns"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "past_exam_questions_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "past_exam_questions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_standing_directives: {
        Row: {
          created_at: string
          created_by_run_id: string | null
          directives: Json
          id: string
          label: string
          source_message_id: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          created_by_run_id?: string | null
          directives: Json
          id?: string
          label: string
          source_message_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          created_by_run_id?: string | null
          directives?: Json
          id?: string
          label?: string
          source_message_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "plan_standing_directives_created_by_run_id_fkey"
            columns: ["created_by_run_id"]
            isOneToOne: false
            referencedRelation: "weekly_plan_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "plan_standing_directives_message_fk"
            columns: ["source_message_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "plan_standing_directives_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          auto_save_exams: boolean
          auto_weekly_plan: boolean
          blocked_weekdays: number[]
          boox_page_size: string
          capacity_overrides: Json
          card_new_per_day: number
          cards_from_mistakes: boolean
          created_at: string
          day_window_end: string
          day_window_start: string
          display_name: string | null
          hidden_modules: string[]
          id: string
          llm_effort: string | null
          llm_key_hint: string | null
          llm_key_set_at: string | null
          llm_model: string | null
          outside_dismiss_expired: boolean
          outside_log_days: number
          quiz_settings: Json
          review_push_hour: number | null
          review_push_sent_on: string | null
          setup_guide: Json
          study_style: string
          timezone: string
          updated_at: string
        }
        Insert: {
          auto_save_exams?: boolean
          auto_weekly_plan?: boolean
          blocked_weekdays?: number[]
          boox_page_size?: string
          capacity_overrides?: Json
          card_new_per_day?: number
          cards_from_mistakes?: boolean
          created_at?: string
          day_window_end?: string
          day_window_start?: string
          display_name?: string | null
          hidden_modules?: string[]
          id: string
          llm_effort?: string | null
          llm_key_hint?: string | null
          llm_key_set_at?: string | null
          llm_model?: string | null
          outside_dismiss_expired?: boolean
          outside_log_days?: number
          quiz_settings?: Json
          review_push_hour?: number | null
          review_push_sent_on?: string | null
          setup_guide?: Json
          study_style?: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          auto_save_exams?: boolean
          auto_weekly_plan?: boolean
          blocked_weekdays?: number[]
          boox_page_size?: string
          capacity_overrides?: Json
          card_new_per_day?: number
          cards_from_mistakes?: boolean
          created_at?: string
          day_window_end?: string
          day_window_start?: string
          display_name?: string | null
          hidden_modules?: string[]
          id?: string
          llm_effort?: string | null
          llm_key_hint?: string | null
          llm_key_set_at?: string | null
          llm_model?: string | null
          outside_dismiss_expired?: boolean
          outside_log_days?: number
          quiz_settings?: Json
          review_push_hour?: number | null
          review_push_sent_on?: string | null
          setup_guide?: Json
          study_style?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: []
      }
      push_tokens: {
        Row: {
          created_at: string
          last_seen_at: string
          platform: string
          token: string
          user_id: string
        }
        Insert: {
          created_at?: string
          last_seen_at?: string
          platform: string
          token: string
          user_id: string
        }
        Update: {
          created_at?: string
          last_seen_at?: string
          platform?: string
          token?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      quiz_notes: {
        Row: {
          body: string
          created_at: string
          id: string
          message_id: string
          question_id: string
          quiz_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          message_id: string
          question_id: string
          quiz_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          message_id?: string
          question_id?: string
          quiz_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "quiz_notes_message_fk"
            columns: ["message_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "quiz_notes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limit_hits: {
        Row: {
          bucket: string
          created_at: string
          id: number
          user_id: string
        }
        Insert: {
          bucket: string
          created_at?: string
          id?: never
          user_id: string
        }
        Update: {
          bucket?: string
          created_at?: string
          id?: never
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "rate_limit_hits_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      session_debriefs: {
        Row: {
          actual_minutes: number
          body: string | null
          book: string
          cause: string | null
          created_at: string
          estimate_minutes: number | null
          id: string
          label: string | null
          local_date: string
          mistake_id: string | null
          question: string | null
          reason: string
          task_id: string | null
          topic_id: string
          user_id: string
        }
        Insert: {
          actual_minutes: number
          body?: string | null
          book: string
          cause?: string | null
          created_at?: string
          estimate_minutes?: number | null
          id: string
          label?: string | null
          local_date: string
          mistake_id?: string | null
          question?: string | null
          reason: string
          task_id?: string | null
          topic_id: string
          user_id: string
        }
        Update: {
          actual_minutes?: number
          body?: string | null
          book?: string
          cause?: string | null
          created_at?: string
          estimate_minutes?: number | null
          id?: string
          label?: string | null
          local_date?: string
          mistake_id?: string | null
          question?: string | null
          reason?: string
          task_id?: string | null
          topic_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "session_debriefs_mistake_fk"
            columns: ["mistake_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topic_mistakes"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "session_debriefs_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "session_debriefs_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "session_debriefs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      signup_allowed_emails: {
        Row: {
          created_at: string
          email: string
          note: string | null
        }
        Insert: {
          created_at?: string
          email: string
          note?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          note?: string | null
        }
        Relationships: []
      }
      signup_email_domains: {
        Row: {
          created_at: string
          domain: string
          note: string | null
        }
        Insert: {
          created_at?: string
          domain: string
          note?: string | null
        }
        Update: {
          created_at?: string
          domain?: string
          note?: string | null
        }
        Relationships: []
      }
      storage_trash: {
        Row: {
          bucket: string
          created_at: string
          id: number
          path: string
          user_id: string
        }
        Insert: {
          bucket: string
          created_at?: string
          id?: never
          path: string
          user_id: string
        }
        Update: {
          bucket?: string
          created_at?: string
          id?: never
          path?: string
          user_id?: string
        }
        Relationships: []
      }
      student_questions: {
        Row: {
          actor: string
          answer_text: string | null
          answered_at: string | null
          answered_option: string | null
          created_at: string
          id: string
          options: Json
          row_refs: Json
          text: string
          updated_at: string
          urgent: boolean
          user_id: string
        }
        Insert: {
          actor?: string
          answer_text?: string | null
          answered_at?: string | null
          answered_option?: string | null
          created_at?: string
          id?: string
          options?: Json
          row_refs?: Json
          text: string
          updated_at?: string
          urgent?: boolean
          user_id: string
        }
        Update: {
          actor?: string
          answer_text?: string | null
          answered_at?: string | null
          answered_option?: string | null
          created_at?: string
          id?: string
          options?: Json
          row_refs?: Json
          text?: string
          updated_at?: string
          urgent?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "student_questions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      study_attempt_items: {
        Row: {
          attempt_id: string
          created_at: string
          follow_through: boolean
          id: string
          max_points: number
          note: string | null
          part: string | null
          pattern_code: string | null
          pattern_id: string | null
          points: number
          position: number
          question: string
          status: string
          tags: string[]
          topic_id: string | null
          user_id: string
        }
        Insert: {
          attempt_id: string
          created_at?: string
          follow_through?: boolean
          id?: string
          max_points: number
          note?: string | null
          part?: string | null
          pattern_code?: string | null
          pattern_id?: string | null
          points: number
          position?: number
          question: string
          status: string
          tags?: string[]
          topic_id?: string | null
          user_id: string
        }
        Update: {
          attempt_id?: string
          created_at?: string
          follow_through?: boolean
          id?: string
          max_points?: number
          note?: string | null
          part?: string | null
          pattern_code?: string | null
          pattern_id?: string | null
          points?: number
          position?: number
          question?: string
          status?: string
          tags?: string[]
          topic_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "study_attempt_items_attempt_fk"
            columns: ["attempt_id", "user_id"]
            isOneToOne: false
            referencedRelation: "study_attempts"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "study_attempt_items_pattern_fk"
            columns: ["pattern_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topic_patterns"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "study_attempt_items_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "study_attempt_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      study_attempts: {
        Row: {
          actor: string
          attempted_on: string
          created_at: string
          exam_id: string | null
          id: string
          points_got: number
          points_in_scope_max: number
          points_max: number
          source_attachment_id: string | null
          source_kind: string
          source_message_id: string | null
          summary: Json
          task_id: string | null
          title: string
          user_id: string
        }
        Insert: {
          actor?: string
          attempted_on: string
          created_at?: string
          exam_id?: string | null
          id?: string
          points_got?: number
          points_in_scope_max?: number
          points_max?: number
          source_attachment_id?: string | null
          source_kind: string
          source_message_id?: string | null
          summary?: Json
          task_id?: string | null
          title: string
          user_id: string
        }
        Update: {
          actor?: string
          attempted_on?: string
          created_at?: string
          exam_id?: string | null
          id?: string
          points_got?: number
          points_in_scope_max?: number
          points_max?: number
          source_attachment_id?: string | null
          source_kind?: string
          source_message_id?: string | null
          summary?: Json
          task_id?: string | null
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "study_attempts_exam_fk"
            columns: ["exam_id", "user_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "study_attempts_source_attachment_fk"
            columns: ["source_attachment_id", "user_id"]
            isOneToOne: false
            referencedRelation: "attachments"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "study_attempts_source_message_fk"
            columns: ["source_message_id", "user_id"]
            isOneToOne: false
            referencedRelation: "assistant_messages"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "study_attempts_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "study_attempts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      study_session_edits: {
        Row: {
          actor: string
          after_data: Json
          before_data: Json
          created_at: string
          id: string
          note: string | null
          session_id: string
          source: string
          user_id: string
        }
        Insert: {
          actor?: string
          after_data: Json
          before_data: Json
          created_at?: string
          id?: string
          note?: string | null
          session_id: string
          source: string
          user_id: string
        }
        Update: {
          actor?: string
          after_data?: Json
          before_data?: Json
          created_at?: string
          id?: string
          note?: string | null
          session_id?: string
          source?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "study_session_edits_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      syllabus_uploads: {
        Row: {
          course_id: string | null
          created_at: string
          error_message: string | null
          findings: Json | null
          findings_settled_at: string | null
          id: string
          llm_model: string | null
          original_filename: string
          processed_at: string | null
          status: Database["public"]["Enums"]["processing_status"]
          storage_path: string
          updated_at: string
          user_id: string
        }
        Insert: {
          course_id?: string | null
          created_at?: string
          error_message?: string | null
          findings?: Json | null
          findings_settled_at?: string | null
          id?: string
          llm_model?: string | null
          original_filename: string
          processed_at?: string | null
          status?: Database["public"]["Enums"]["processing_status"]
          storage_path: string
          updated_at?: string
          user_id: string
        }
        Update: {
          course_id?: string | null
          created_at?: string
          error_message?: string | null
          findings?: Json | null
          findings_settled_at?: string | null
          id?: string
          llm_model?: string | null
          original_filename?: string
          processed_at?: string | null
          status?: Database["public"]["Enums"]["processing_status"]
          storage_path?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "syllabus_uploads_course_fk"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "syllabus_uploads_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      task_notes: {
        Row: {
          body: string
          created_at: string
          id: string
          source_daily_log_id: string | null
          task_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          source_daily_log_id?: string | null
          task_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          source_daily_log_id?: string | null
          task_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_notes_source_log_fk"
            columns: ["source_daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "task_notes_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "task_notes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      task_sessions: {
        Row: {
          created_at: string
          ended_at: string | null
          id: string
          minutes: number | null
          source_daily_log_id: string | null
          started_at: string
          task_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          ended_at?: string | null
          id?: string
          minutes?: number | null
          source_daily_log_id?: string | null
          started_at?: string
          task_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          ended_at?: string | null
          id?: string
          minutes?: number | null
          source_daily_log_id?: string | null
          started_at?: string
          task_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_sessions_source_log_fk"
            columns: ["source_daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "task_sessions_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "task_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      task_tidy_backup: {
        Row: {
          action: string
          estimated_minutes: number | null
          instructions: string | null
          parent_task_id: string | null
          saved_at: string
          source: Database["public"]["Enums"]["task_source"]
          status: Database["public"]["Enums"]["task_status"]
          target_count: number | null
          task_id: string
          title: string
          type: Database["public"]["Enums"]["task_type"]
          user_id: string
        }
        Insert: {
          action: string
          estimated_minutes?: number | null
          instructions?: string | null
          parent_task_id?: string | null
          saved_at?: string
          source: Database["public"]["Enums"]["task_source"]
          status: Database["public"]["Enums"]["task_status"]
          target_count?: number | null
          task_id: string
          title: string
          type: Database["public"]["Enums"]["task_type"]
          user_id: string
        }
        Update: {
          action?: string
          estimated_minutes?: number | null
          instructions?: string | null
          parent_task_id?: string | null
          saved_at?: string
          source?: Database["public"]["Enums"]["task_source"]
          status?: Database["public"]["Enums"]["task_status"]
          target_count?: number | null
          task_id?: string
          title?: string
          type?: Database["public"]["Enums"]["task_type"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_tidy_backup_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tasks: {
        Row: {
          completed_at: string | null
          completed_count: number
          confidence_level: number | null
          correct_count: number | null
          created_at: string
          day_allocations: Json | null
          due_date: string
          estimated_minutes: number | null
          id: string
          instructions: string | null
          is_extra: boolean
          is_priority: boolean
          origin_daily_log_id: string | null
          origin_exam_id: string | null
          origin_plan_run_id: string | null
          parent_task_id: string | null
          pinned: boolean
          plan_reason: string | null
          rescheduled_from_task_id: string | null
          score_passed: boolean | null
          source: Database["public"]["Enums"]["task_source"]
          starts_on: string | null
          status: Database["public"]["Enums"]["task_status"]
          target_count: number | null
          title: string
          topic_id: string
          type: Database["public"]["Enums"]["task_type"]
          updated_at: string
          user_id: string
        }
        Insert: {
          completed_at?: string | null
          completed_count?: number
          confidence_level?: number | null
          correct_count?: number | null
          created_at?: string
          day_allocations?: Json | null
          due_date: string
          estimated_minutes?: number | null
          id?: string
          instructions?: string | null
          is_extra?: boolean
          is_priority?: boolean
          origin_daily_log_id?: string | null
          origin_exam_id?: string | null
          origin_plan_run_id?: string | null
          parent_task_id?: string | null
          pinned?: boolean
          plan_reason?: string | null
          rescheduled_from_task_id?: string | null
          score_passed?: boolean | null
          source?: Database["public"]["Enums"]["task_source"]
          starts_on?: string | null
          status?: Database["public"]["Enums"]["task_status"]
          target_count?: number | null
          title: string
          topic_id: string
          type: Database["public"]["Enums"]["task_type"]
          updated_at?: string
          user_id: string
        }
        Update: {
          completed_at?: string | null
          completed_count?: number
          confidence_level?: number | null
          correct_count?: number | null
          created_at?: string
          day_allocations?: Json | null
          due_date?: string
          estimated_minutes?: number | null
          id?: string
          instructions?: string | null
          is_extra?: boolean
          is_priority?: boolean
          origin_daily_log_id?: string | null
          origin_exam_id?: string | null
          origin_plan_run_id?: string | null
          parent_task_id?: string | null
          pinned?: boolean
          plan_reason?: string | null
          rescheduled_from_task_id?: string | null
          score_passed?: boolean | null
          source?: Database["public"]["Enums"]["task_source"]
          starts_on?: string | null
          status?: Database["public"]["Enums"]["task_status"]
          target_count?: number | null
          title?: string
          topic_id?: string
          type?: Database["public"]["Enums"]["task_type"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_origin_exam_fk"
            columns: ["origin_exam_id", "user_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "tasks_origin_log_fk"
            columns: ["origin_daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "tasks_origin_plan_run_id_fkey"
            columns: ["origin_plan_run_id"]
            isOneToOne: false
            referencedRelation: "weekly_plan_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_parent_fk"
            columns: ["parent_task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "tasks_rescheduled_from_fk"
            columns: ["rescheduled_from_task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "tasks_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "tasks_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      topic_briefings: {
        Row: {
          answers: string[]
          created_at: string
          markdown: string
          pre_questions: string[]
          topic_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          answers?: string[]
          created_at?: string
          markdown: string
          pre_questions: string[]
          topic_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          answers?: string[]
          created_at?: string
          markdown?: string
          pre_questions?: string[]
          topic_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "topic_briefings_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "topic_briefings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      topic_mistakes: {
        Row: {
          body: string
          card_eligible: boolean | null
          card_pending_since: string | null
          concept: string | null
          correction: string | null
          created_at: string
          id: string
          last_seen_at: string
          occurrences: number
          reopened_count: number
          resolved_at: string | null
          resolved_by_daily_log_id: string | null
          source_daily_log_id: string | null
          tags: string[]
          task_id: string | null
          topic_id: string
          user_id: string
        }
        Insert: {
          body: string
          card_eligible?: boolean | null
          card_pending_since?: string | null
          concept?: string | null
          correction?: string | null
          created_at?: string
          id?: string
          last_seen_at?: string
          occurrences?: number
          reopened_count?: number
          resolved_at?: string | null
          resolved_by_daily_log_id?: string | null
          source_daily_log_id?: string | null
          tags?: string[]
          task_id?: string | null
          topic_id: string
          user_id: string
        }
        Update: {
          body?: string
          card_eligible?: boolean | null
          card_pending_since?: string | null
          concept?: string | null
          correction?: string | null
          created_at?: string
          id?: string
          last_seen_at?: string
          occurrences?: number
          reopened_count?: number
          resolved_at?: string | null
          resolved_by_daily_log_id?: string | null
          source_daily_log_id?: string | null
          tags?: string[]
          task_id?: string | null
          topic_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "topic_mistakes_log_fk"
            columns: ["source_daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "topic_mistakes_resolved_by_fk"
            columns: ["resolved_by_daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "topic_mistakes_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "topic_mistakes_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "topic_mistakes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      topic_patterns: {
        Row: {
          archived_at: string | null
          created_at: string
          formulas: string[]
          id: string
          position: number
          steps: string[]
          title: string
          topic_id: string
          traps: string[]
          updated_at: string
          user_id: string
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          formulas?: string[]
          id?: string
          position?: number
          steps?: string[]
          title: string
          topic_id: string
          traps?: string[]
          updated_at?: string
          user_id: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          formulas?: string[]
          id?: string
          position?: number
          steps?: string[]
          title?: string
          topic_id?: string
          traps?: string[]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "topic_patterns_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "topic_patterns_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      topic_review_events: {
        Row: {
          attempted_count: number | null
          confidence: number | null
          correct_count: number | null
          created_at: string
          daily_log_id: string | null
          ease_after: number
          ease_before: number
          exam_id: string | null
          id: string
          interval_after: number
          interval_before: number
          last_reviewed_before: string | null
          next_review_before: string | null
          next_review_on: string | null
          quality: number
          repetitions_after: number
          repetitions_before: number
          reviewed_on: string
          source: string
          task_id: string | null
          topic_id: string
          user_id: string
          was_early: boolean
        }
        Insert: {
          attempted_count?: number | null
          confidence?: number | null
          correct_count?: number | null
          created_at?: string
          daily_log_id?: string | null
          ease_after: number
          ease_before: number
          exam_id?: string | null
          id?: string
          interval_after: number
          interval_before: number
          last_reviewed_before?: string | null
          next_review_before?: string | null
          next_review_on?: string | null
          quality: number
          repetitions_after: number
          repetitions_before: number
          reviewed_on: string
          source: string
          task_id?: string | null
          topic_id: string
          user_id: string
          was_early?: boolean
        }
        Update: {
          attempted_count?: number | null
          confidence?: number | null
          correct_count?: number | null
          created_at?: string
          daily_log_id?: string | null
          ease_after?: number
          ease_before?: number
          exam_id?: string | null
          id?: string
          interval_after?: number
          interval_before?: number
          last_reviewed_before?: string | null
          next_review_before?: string | null
          next_review_on?: string | null
          quality?: number
          repetitions_after?: number
          repetitions_before?: number
          reviewed_on?: string
          source?: string
          task_id?: string | null
          topic_id?: string
          user_id?: string
          was_early?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "topic_review_events_exam_fk"
            columns: ["exam_id", "user_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "topic_review_events_log_fk"
            columns: ["daily_log_id", "user_id"]
            isOneToOne: false
            referencedRelation: "daily_logs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "topic_review_events_task_fk"
            columns: ["task_id", "user_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "topic_review_events_topic_fk"
            columns: ["topic_id", "user_id"]
            isOneToOne: false
            referencedRelation: "topics"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "topic_review_events_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      topics: {
        Row: {
          chapter: string | null
          course_id: string
          created_at: string
          ease_factor: number
          has_advanced_material: boolean
          id: string
          in_study_cycle: boolean
          interval_days: number
          is_general: boolean
          last_reviewed_at: string | null
          loop_credited_at: string | null
          loop_credited_review_on: string | null
          loop_preserved_steps: string[]
          loop_skipped_steps: string[]
          loop_style: string | null
          next_review_on: string | null
          not_covered: boolean
          position: number
          repetitions: number
          review_suppressed_until: string | null
          review_task_on: string | null
          title: string
          updated_at: string
          user_id: string
          week_number: number | null
        }
        Insert: {
          chapter?: string | null
          course_id: string
          created_at?: string
          ease_factor?: number
          has_advanced_material?: boolean
          id?: string
          in_study_cycle?: boolean
          interval_days?: number
          is_general?: boolean
          last_reviewed_at?: string | null
          loop_credited_at?: string | null
          loop_credited_review_on?: string | null
          loop_preserved_steps?: string[]
          loop_skipped_steps?: string[]
          loop_style?: string | null
          next_review_on?: string | null
          not_covered?: boolean
          position?: number
          repetitions?: number
          review_suppressed_until?: string | null
          review_task_on?: string | null
          title: string
          updated_at?: string
          user_id: string
          week_number?: number | null
        }
        Update: {
          chapter?: string | null
          course_id?: string
          created_at?: string
          ease_factor?: number
          has_advanced_material?: boolean
          id?: string
          in_study_cycle?: boolean
          interval_days?: number
          is_general?: boolean
          last_reviewed_at?: string | null
          loop_credited_at?: string | null
          loop_credited_review_on?: string | null
          loop_preserved_steps?: string[]
          loop_skipped_steps?: string[]
          loop_style?: string | null
          next_review_on?: string | null
          not_covered?: boolean
          position?: number
          repetitions?: number
          review_suppressed_until?: string | null
          review_task_on?: string | null
          title?: string
          updated_at?: string
          user_id?: string
          week_number?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "topics_course_fk"
            columns: ["course_id", "user_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "topics_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      undo_batches: {
        Row: {
          actor: string
          after_summary: Json
          before_state: Json
          created_at: string
          id: string
          kind: string
          label: string
          reverted_at: string | null
          user_id: string
        }
        Insert: {
          actor?: string
          after_summary?: Json
          before_state?: Json
          created_at?: string
          id?: string
          kind: string
          label: string
          reverted_at?: string | null
          user_id: string
        }
        Update: {
          actor?: string
          after_summary?: Json
          before_state?: Json
          created_at?: string
          id?: string
          kind?: string
          label?: string
          reverted_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "undo_batches_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      weekly_plan_run_deletions: {
        Row: {
          created_at: string
          id: string
          run_id: string
          snapshot: Json
          task_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          run_id: string
          snapshot: Json
          task_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          run_id?: string
          snapshot?: Json
          task_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "weekly_plan_run_deletions_run_fk"
            columns: ["run_id", "user_id"]
            isOneToOne: false
            referencedRelation: "weekly_plan_runs"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "weekly_plan_run_deletions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      weekly_plan_runs: {
        Row: {
          applied_at: string | null
          created_at: string
          day: string | null
          directives: Json
          expected_removals: string[]
          id: string
          interpretation: Json
          mode: string
          plan: Json
          request_text: string | null
          reverted_at: string | null
          source: string
          standing: Json | null
          status: string
          summary: Json
          user_id: string
          week_end: string
          week_start: string
        }
        Insert: {
          applied_at?: string | null
          created_at?: string
          day?: string | null
          directives?: Json
          expected_removals?: string[]
          id?: string
          interpretation?: Json
          mode?: string
          plan?: Json
          request_text?: string | null
          reverted_at?: string | null
          source: string
          standing?: Json | null
          status?: string
          summary?: Json
          user_id: string
          week_end: string
          week_start: string
        }
        Update: {
          applied_at?: string | null
          created_at?: string
          day?: string | null
          directives?: Json
          expected_removals?: string[]
          id?: string
          interpretation?: Json
          mode?: string
          plan?: Json
          request_text?: string | null
          reverted_at?: string | null
          source?: string
          standing?: Json | null
          status?: string
          summary?: Json
          user_id?: string
          week_end?: string
          week_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "weekly_plan_runs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      mas_project_stats: {
        Row: {
          done_count: number | null
          done_minutes: number | null
          goal_count: number | null
          last_worked_at: string | null
          measured_minutes: number | null
          open_count: number | null
          open_minutes: number | null
          page_count: number | null
          pool_count: number | null
          project_id: string | null
          unmeasured_done_minutes: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      _merge_topics_step: {
        Args: { p_from_ids: string[]; p_into_id: string; p_user: string }
        Returns: Json
      }
      account_storage_objects: {
        Args: { p_user_id: string }
        Returns: {
          bucket: string
          path: string
        }[]
      }
      admin_error_digest: { Args: { p_days?: number }; Returns: Json }
      admin_error_group_reports: {
        Args: { p_fingerprint: string; p_limit?: number }
        Returns: Json
      }
      admin_set_error_group_resolved: {
        Args: { p_fingerprint: string; p_note?: string; p_resolved: boolean }
        Returns: Json
      }
      agent_sync_overview: { Args: never; Returns: Json }
      answer_student_question: {
        Args: {
          p_answer_text?: string
          p_answered_option?: string
          p_question_id: string
        }
        Returns: Json
      }
      apply_checkin_edits: {
        Args: {
          p_daily_log_id: string
          p_exam_changes?: Json
          p_mistake_resolutions?: Json
          p_task_edits?: Json
          p_task_groups?: Json
          p_task_notes?: Json
          p_time_logs?: Json
          p_user_id: string
        }
        Returns: Json
      }
      apply_checkin_exam_scopes: {
        Args: { p_daily_log_id: string; p_scopes?: Json; p_user_id: string }
        Returns: number
      }
      apply_checkin_extras: {
        Args: {
          p_daily_log_id: string
          p_exam_links?: Json
          p_exam_results?: Json
          p_extra_work?: Json
          p_priorities?: Json
          p_user_id: string
        }
        Returns: Json
      }
      apply_checkin_mistakes: {
        Args: { p_daily_log_id: string; p_mistakes: Json; p_user_id: string }
        Returns: number
      }
      apply_checkin_reopen_weekdays: {
        Args: { p_daily_log_id: string; p_user_id: string; p_weekdays?: Json }
        Returns: number[]
      }
      apply_checkin_ungroup: {
        Args: { p_daily_log_id: string; p_parent_ids?: Json; p_user_id: string }
        Returns: Json
      }
      apply_daily_checkin: {
        Args: {
          p_block_weekdays?: Json
          p_daily_log_id: string
          p_llm_model: string
          p_new_tasks: Json
          p_summary: string
          p_task_moves?: Json
          p_task_removals?: Json
          p_task_updates: Json
          p_topic_flags?: Json
          p_topic_reviews: Json
          p_user_id: string
        }
        Returns: Json
      }
      apply_exam_cram_plan: {
        Args: { p_exam_id: string; p_tasks: Json }
        Returns: Json
      }
      apply_exam_retro: {
        Args: {
          p_exam_id: string
          p_flagged_topic_ids?: string[]
          p_note: string
          p_outcome: number
        }
        Returns: Json
      }
      apply_syllabus_ingestion: {
        Args: {
          p_llm_model: string
          p_payload: Json
          p_upload_id: string
          p_user_id: string
        }
        Returns: Json
      }
      apply_topic_course_batch: {
        Args: {
          p_actor?: string
          p_kind: string
          p_label: string
          p_ops?: Json
        }
        Returns: Json
      }
      apply_topic_review: {
        Args: {
          p_attempted?: number
          p_confidence?: number
          p_correct?: number
          p_on: string
          p_quality: number
          p_source: string
          p_task_id?: string
          p_topic_id: string
          p_user_id: string
        }
        Returns: Json
      }
      apply_weekly_plan: {
        Args: {
          p_tasks: Json
          p_user_id: string
          p_week_end: string
          p_week_start: string
        }
        Returns: Json
      }
      apply_weekly_plan_run: {
        Args: { p_run_id: string; p_user_id: string }
        Returns: Json
      }
      assistant_file_space_used: { Args: never; Returns: number }
      attachment_bytes_used: { Args: { p_user: string }; Returns: number }
      attachment_space_used: { Args: never; Returns: number }
      automation_bytes_used: { Args: { p_user: string }; Returns: number }
      automation_check_queue: { Args: { p_user: string }; Returns: undefined }
      automation_claim_job: {
        Args: { p_kinds: string[]; p_worker: string }
        Returns: string
      }
      automation_input_file: {
        Args: {
          p_exts: string[]
          p_name: string
          p_path: string
          p_user: string
        }
        Returns: Json
      }
      automation_library_pdf: {
        Args: { p_id: string; p_user: string }
        Returns: Json
      }
      automation_options: { Args: { p_options: Json }; Returns: Json }
      automation_overview: { Args: never; Returns: Json }
      automation_pages: { Args: { p_pages: string }; Returns: string }
      automation_reap: { Args: { p_user: string }; Returns: number }
      automation_space_used: { Args: never; Returns: number }
      automation_timestamp: { Args: { p_text: string }; Returns: string }
      automation_uuid: { Args: { p_text: string }; Returns: string }
      automation_worker_log: {
        Args: { p_lines: Json; p_token: string }
        Returns: Json
      }
      automation_worker_of: {
        Args: { p_token: string }
        Returns: {
          call_count: number
          call_window_started_at: string | null
          created_at: string
          defaults: Json
          host: string | null
          id: string
          info: Json
          instance: string | null
          label: string
          last_seen_at: string | null
          revoked_at: string | null
          stopped_at: string | null
          token_hash: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "automation_workers"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      automation_worker_ping: {
        Args: {
          p_defaults?: Json
          p_host?: string
          p_info?: Json
          p_instance?: string
          p_startup?: boolean
          p_stop?: boolean
          p_token: string
        }
        Returns: Json
      }
      automation_worker_state: {
        Args: { p_user: string; p_worker: string }
        Returns: Json
      }
      automation_worker_throttle: {
        Args: { p_worker: string }
        Returns: undefined
      }
      backdate_checkin_completions: {
        Args: { p_completions: Json; p_daily_log_id: string; p_user_id: string }
        Returns: number
      }
      cancel_automation_job: { Args: { p_id: string }; Returns: string }
      claim_focus_timer_code: {
        Args: {
          p_code: string
          p_device_id: string
          p_label?: string
          p_source: string
        }
        Returns: Json
      }
      clear_gcal_credentials: {
        Args: { p_user_id: string }
        Returns: undefined
      }
      clear_gmail_credentials: {
        Args: { p_forget_client?: boolean }
        Returns: undefined
      }
      clear_llm_api_key: { Args: never; Returns: undefined }
      clear_lms_credentials: {
        Args: { p_forget?: boolean }
        Returns: undefined
      }
      clear_mcp_server_token: {
        Args: { p_server_id: string }
        Returns: undefined
      }
      close_mas_day: {
        Args: {
          p_day: string
          p_energy?: number
          p_move_to?: string
          p_reflection?: string
          p_to_pool?: boolean
        }
        Returns: Json
      }
      complete_mixed_set: {
        Args: { p_on?: string; p_results: Json; p_task_id: string }
        Returns: Json
      }
      configure_calendar_sync_cron: {
        Args: { p_function_url: string; p_service_key: string }
        Returns: string
      }
      configure_weekly_plan_cron: {
        Args: { p_function_url: string; p_service_key: string }
        Returns: string
      }
      convert_radar_to_mas_task: {
        Args: {
          p_radar_id: string
          p_scheduled_date?: string
          p_task_id?: string
          p_title?: string
        }
        Returns: string
      }
      course_general_topic: { Args: { p_course_id: string }; Returns: string }
      create_due_review_tasks: {
        Args: {
          p_budget_minutes: number
          p_max_topics: number
          p_today: string
          p_user_id: string
        }
        Returns: Json
      }
      create_mcp_handoff: {
        Args: {
          p_connection_id?: string
          p_needs?: string
          p_refs?: Json
          p_request: string
        }
        Returns: {
          code: string
          handoff_id: string
          thread_id: string
        }[]
      }
      delete_daily_checkin: {
        Args: { p_daily_log_id: string; p_revert?: boolean }
        Returns: Json
      }
      dismiss_lms_events: {
        Args: { p_ids: string[]; p_undo?: boolean }
        Returns: number
      }
      dismiss_radar_alert: {
        Args: { p_radar_id: string; p_undo?: boolean }
        Returns: string
      }
      distribute_milestone_to_tasks: {
        Args: { p_milestone_id: string; p_tasks: Json }
        Returns: Json
      }
      edit_study_session: {
        Args: {
          p_actor?: string
          p_clear_subject?: boolean
          p_course_id?: string
          p_minutes?: number
          p_note?: string
          p_session_id: string
          p_source: string
          p_started_at?: string
          p_task_id?: string
          p_topic_id?: string
        }
        Returns: Json
      }
      email_may_sign_up: { Args: { p_email: string }; Returns: boolean }
      ensure_daily_note: {
        Args: { p_body?: string; p_date: string }
        Returns: string
      }
      ensure_mas_routine_tasks: {
        Args: { p_days?: number; p_from?: string }
        Returns: number
      }
      ensure_review_tasks: {
        Args: {
          p_budget_minutes?: number
          p_max_topics?: number
          p_today: string
        }
        Returns: Json
      }
      error_digest_payload: {
        Args: { p_from: string; p_to: string }
        Returns: Json
      }
      error_group_label: {
        Args: { p_kind: string; p_location: string; p_source: string }
        Returns: string
      }
      export_my_data: { Args: { p_table?: string }; Returns: Json }
      file_checkin_attachments: {
        Args: { p_daily_log_id: string; p_filings?: Json; p_user_id: string }
        Returns: Json
      }
      file_library: {
        Args: never
        Returns: {
          category: string
          content_sha256: string
          course_color: string
          course_id: string
          course_name: string
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["attachment_kind"]
          mime_type: string
          no_handwriting: boolean
          origin: string
          page_count: number
          project_color: string
          project_id: string
          project_page_id: string
          project_page_title: string
          project_title: string
          size_bytes: number
          starred_at: string
          storage_path: string
          task_id: string
          task_title: string
          text_status: string
          title: string
          topic_id: string
          topic_title: string
          topic_week: number
          updated_at: string
          url: string
        }[]
      }
      first_review_of: {
        Args: { p_style: string }
        Returns: Record<string, unknown>
      }
      focus_timer_devices: {
        Args: never
        Returns: {
          id: string
          label: string
          last_used_at: string
          linked_at: string
        }[]
      }
      focus_timer_link_status: {
        Args: never
        Returns: {
          last_used_at: string
          linked_at: string
        }[]
      }
      fold_tr: { Args: { p_text: string }; Returns: string }
      freeze_mas_project: {
        Args: { p_next?: string; p_project_id: string; p_until?: string }
        Returns: Json
      }
      gcal_secret_name: { Args: { p_user_id: string }; Returns: string }
      gmail_secret_name: {
        Args: { p_kind: string; p_user_id: string }
        Returns: string
      }
      group_learning_pair: {
        Args: { p_child_ids: string[]; p_due_date: string; p_title: string }
        Returns: string
      }
      guess_attachment_category: {
        Args: { p_mime: string; p_title: string; p_url: string }
        Returns: string
      }
      hit_rate_limit: {
        Args: {
          p_bucket: string
          p_limit: number
          p_user_id: string
          p_window_seconds: number
        }
        Returns: boolean
      }
      html_escape: { Args: { p_text: string }; Returns: string }
      is_app_admin: { Args: never; Returns: boolean }
      is_valid_capacity_overrides: { Args: { p_value: Json }; Returns: boolean }
      is_valid_quiz_settings: { Args: { p_value: Json }; Returns: boolean }
      is_valid_timezone: { Args: { p_name: string }; Returns: boolean }
      issue_agent_sync_token: { Args: { p_label?: string }; Returns: Json }
      issue_automation_worker: { Args: { p_label?: string }; Returns: Json }
      issue_focus_timer_code: { Args: never; Returns: Json }
      issue_focus_timer_link: { Args: never; Returns: Json }
      kick_off_calendar_sync: { Args: never; Returns: number }
      kick_off_weekly_plans: { Args: never; Returns: number }
      llm_key_secret_name: { Args: { p_user_id: string }; Returns: string }
      lms_secret_name: { Args: { p_user_id: string }; Returns: string }
      log_study_time: {
        Args: {
          p_course_id?: string
          p_minutes: number
          p_started_at: string
          p_task_id?: string
          p_topic_id?: string
        }
        Returns: Json
      }
      log_topic_review: {
        Args: { p_confidence: number; p_on?: string; p_topic_id: string }
        Returns: Json
      }
      loop_finished_by: {
        Args: { p_steps: string[]; p_style: string }
        Returns: boolean
      }
      lose_gcal_connection: {
        Args: { p_error: string; p_refresh_token: string; p_user_id: string }
        Returns: boolean
      }
      mark_gcal_dirty_for_user: {
        Args: { p_schedule_only?: boolean; p_user_id: string }
        Returns: undefined
      }
      mas_checklist_valid: { Args: { p_items: Json }; Returns: boolean }
      mcp_append_call: {
        Args: {
          p_actor: string
          p_capabilities: Json
          p_refs: Json
          p_text: string
          p_thread_id: string
          p_user_id: string
        }
        Returns: {
          answer_id: string
          question_id: string
        }[]
      }
      mcp_call_thread: {
        Args: {
          p_capabilities: Json
          p_client: string
          p_connection_id: string
          p_session_id: string
          p_user_id: string
        }
        Returns: string
      }
      mcp_session_lock: {
        Args: { p_seconds: number; p_session_id: string; p_user_id: string }
        Returns: boolean
      }
      mcp_session_unlock: {
        Args: { p_session_id: string; p_user_id: string }
        Returns: undefined
      }
      mcp_token_secret_name: { Args: { p_server_id: string }; Returns: string }
      merge_topics: {
        Args: {
          p_actor?: string
          p_from_ids: string[]
          p_into_id: string
          p_label?: string
        }
        Returns: Json
      }
      module_open: {
        Args: { p_module: string; p_user_id: string }
        Returns: boolean
      }
      move_tasks: {
        Args: { p_due_date: string; p_task_ids: string[] }
        Returns: number
      }
      note_link_key: { Args: { p_title: string }; Returns: string }
      note_link_title: { Args: { p_title: string }; Returns: string }
      note_properties_ok: { Args: { p: Json }; Returns: boolean }
      note_snapshot_limit: { Args: never; Returns: number }
      parse_note_links: {
        Args: { p_body: string }
        Returns: {
          alias: string
          embed: boolean
          heading: string
          link_position: number
          target_key: string
          target_kind: string
          target_text: string
        }[]
      }
      prune_automation_logs: { Args: never; Returns: number }
      prune_file_texts: { Args: never; Returns: number }
      queue_automation_exam: {
        Args: {
          p_course_id?: string
          p_extra?: string
          p_options?: Json
          p_sources: Json
          p_title?: string
          p_topic_id?: string
        }
        Returns: string
      }
      queue_automation_note: {
        Args: {
          p_course_id?: string
          p_input: Json
          p_options?: Json
          p_title?: string
          p_topic_id?: string
        }
        Returns: string
      }
      queue_automation_prompt: {
        Args: { p_current: string; p_request: string }
        Returns: string
      }
      read_expo_access_token: { Args: never; Returns: string }
      read_gcal_credentials: { Args: { p_user_id: string }; Returns: Json }
      read_gmail_credentials: { Args: { p_user_id: string }; Returns: Json }
      read_llm_api_key: { Args: { p_user_id: string }; Returns: string }
      read_lms_credentials: { Args: { p_user_id: string }; Returns: Json }
      read_mcp_server_token: {
        Args: { p_server_id: string; p_user_id: string }
        Returns: string
      }
      recall_quality: {
        Args: {
          p_attempted: number
          p_confidence: number
          p_correct: number
          p_failed: boolean
        }
        Returns: number
      }
      record_card_review: {
        Args: {
          p_after: Json
          p_card_id: string
          p_duration_ms?: number
          p_expected_reps?: number
          p_rating: number
          p_reviewed_on: string
        }
        Returns: Json
      }
      record_checkin_reviews: {
        Args: { p_daily_log_id: string; p_reviews: Json; p_user_id: string }
        Returns: number
      }
      record_session_debrief: {
        Args: {
          p_actual_minutes: number
          p_body?: string
          p_cause?: string
          p_estimate_minutes?: number
          p_id: string
          p_mistake_id?: string
          p_on: string
          p_question?: string
          p_reason: string
          p_task_id: string
          p_to_book?: boolean
        }
        Returns: Json
      }
      refresh_note_links: {
        Args: { p_body: string; p_note_id: string; p_user_id: string }
        Returns: undefined
      }
      register_push_token: {
        Args: { p_platform: string; p_token: string }
        Returns: undefined
      }
      reopen_mas_day: { Args: { p_day: string }; Returns: Json }
      replace_card: {
        Args: { p_card_id: string; p_cards: Json }
        Returns: Json
      }
      report_app_error: {
        Args: {
          p_app_version?: string
          p_detail?: Json
          p_kind: string
          p_message: string
          p_platform?: string
        }
        Returns: boolean
      }
      reset_cards: { Args: { p_card_ids: string[] }; Returns: number }
      reset_topic_loop_steps: {
        Args: { p_actor?: string; p_items: Json; p_label: string }
        Returns: Json
      }
      restore_note_snapshot: {
        Args: { p_snapshot_id: string }
        Returns: string
      }
      retry_automation_job: { Args: { p_id: string }; Returns: undefined }
      revert_daily_checkin: { Args: { p_daily_log_id: string }; Returns: Json }
      revert_mas_change_set: { Args: { p_batch_id: string }; Returns: Json }
      revert_undo_batch: { Args: { p_batch_id: string }; Returns: Json }
      revert_weekly_plan_run: { Args: { p_run_id: string }; Returns: Json }
      review_task_copy: {
        Args: { p_style: string; p_topic_title: string }
        Returns: Record<string, unknown>
      }
      revoke_agent_sync_token: { Args: { p_id: string }; Returns: undefined }
      revoke_automation_worker: { Args: { p_id: string }; Returns: undefined }
      revoke_focus_timer_link: {
        Args: { p_link_id?: string }
        Returns: undefined
      }
      save_monthly_goal_plan: {
        Args: {
          p_description?: string
          p_goal_id: string
          p_month_date: string
          p_project_id?: string
          p_strategy_note?: string
          p_target_minutes: number
          p_title: string
          p_weeks?: Json
        }
        Returns: string
      }
      search_everything: {
        Args: { p_query: string }
        Returns: {
          changed: string
          detail: string
          id: string
          in_title: boolean
          kind: string
          snippet: string
          title: string
        }[]
      }
      search_files: {
        Args: { p_query: string }
        Returns: {
          attachment_id: string
          in_title: boolean
          snippet: string
        }[]
      }
      send_error_digest: { Args: never; Returns: number }
      send_review_reminders: { Args: never; Returns: number }
      set_course_general_study: {
        Args: { p_course_id: string; p_on: boolean }
        Returns: undefined
      }
      set_course_lms_link: {
        Args: { p_course_id: string; p_lms_course_id?: number }
        Returns: undefined
      }
      set_exam_topics: {
        Args: { p_exam_id: string; p_topic_ids: string[] }
        Returns: number
      }
      set_gcal_credentials: {
        Args: {
          p_calendar_id?: string
          p_calendar_name?: string
          p_refresh_token: string
          p_user_id: string
        }
        Returns: undefined
      }
      set_gmail_client: {
        Args: { p_client_id: string; p_client_secret: string }
        Returns: Json
      }
      set_gmail_credentials: {
        Args: { p_email: string; p_refresh_token: string; p_user_id: string }
        Returns: undefined
      }
      set_llm_api_key: { Args: { p_key: string }; Returns: Json }
      set_lms_calendar: {
        Args: {
          p_calendar_url: string
          p_lms_user_id?: number
          p_site_name?: string
          p_site_url: string
          p_user_id: string
        }
        Returns: undefined
      }
      set_lms_credentials: {
        Args: {
          p_fullname?: string
          p_lms_user_id?: number
          p_login_type?: string
          p_private_token?: string
          p_site_name?: string
          p_site_url: string
          p_token: string
          p_user_id: string
        }
        Returns: undefined
      }
      set_mcp_server_token: {
        Args: { p_server_id: string; p_token: string }
        Returns: Json
      }
      set_study_style: { Args: { p_style: string }; Returns: Json }
      set_task_status: {
        Args: {
          p_confidence?: number
          p_on?: string
          p_status: Database["public"]["Enums"]["task_status"]
          p_task_id: string
        }
        Returns: Json
      }
      set_topics_in_study_cycle: {
        Args: { p_in_cycle: boolean; p_topic_ids: string[] }
        Returns: Json
      }
      settle_syllabus_findings: {
        Args: { p_deadlines?: Json; p_exams?: Json; p_upload_id: string }
        Returns: Json
      }
      setup_guide_valid: { Args: { p: Json }; Returns: boolean }
      setup_progress: { Args: never; Returns: Json }
      signup_domains: { Args: never; Returns: string[] }
      skip_tasks: { Args: { p_task_ids: string[] }; Returns: number }
      sm2_after_loop: {
        Args: { p_ease: number; p_quality: number; p_style?: string }
        Returns: Record<string, unknown>
      }
      sm2_next: {
        Args: {
          p_ease: number
          p_interval: number
          p_quality: number
          p_repetitions: number
        }
        Returns: Record<string, unknown>
      }
      storage_bytes_used: {
        Args: { p_bucket: string; p_user: string }
        Returns: number
      }
      storage_path_is_safe: { Args: { p_path: string }; Returns: boolean }
      storage_quota_ok: {
        Args: { p_bucket: string; p_limit: number }
        Returns: boolean
      }
      task_loop_steps: {
        Args: {
          p_is_extra: boolean
          p_parent_task_id: string
          p_source: string
          p_type: string
        }
        Returns: string[]
      }
      task_materials: {
        Args: { p_task_id: string }
        Returns: {
          bucket: string
          category: string
          created_at: string
          editable: boolean
          id: string
          kind: Database["public"]["Enums"]["attachment_kind"]
          mime_type: string
          no_handwriting: boolean
          relation: string
          size_bytes: number
          starred_at: string
          storage_path: string
          task_id: string
          task_title: string
          title: string
          url: string
        }[]
      }
      task_untouched: { Args: { p_task_id: string }; Returns: boolean }
      tekrar_log_change_event: {
        Args: {
          p_actor?: string
          p_card_ref?: string
          p_kind: string
          p_meta?: Json
          p_row_refs?: Json
          p_summary: string
          p_user_id: string
        }
        Returns: undefined
      }
      tekrar_resolve_actor: { Args: never; Returns: string }
      thaw_mas_project: {
        Args: { p_project_id: string; p_restore?: Json }
        Returns: Json
      }
      tidy_generated_tasks: { Args: { p_user_id?: string }; Returns: Json }
      topic_loop_finished: {
        Args: { p_except_task?: string; p_topic_id: string; p_user_id: string }
        Returns: boolean
      }
      topic_loop_steps: {
        Args: never
        Returns: {
          concept_done: boolean
          feynman_done: boolean
          quiz_done: boolean
          topic_id: string
        }[]
      }
      topic_materials: {
        Args: { p_topic_id: string }
        Returns: {
          bucket: string
          category: string
          created_at: string
          editable: boolean
          id: string
          kind: Database["public"]["Enums"]["attachment_kind"]
          mime_type: string
          no_handwriting: boolean
          relation: string
          size_bytes: number
          starred_at: string
          storage_path: string
          task_id: string
          task_title: string
          title: string
          url: string
        }[]
      }
      undo_card_review: { Args: { p_review_id: string }; Returns: Json }
      undo_task_review: {
        Args: { p_task_id: string; p_user_id: string }
        Returns: boolean
      }
      undo_weekly_plan_run: {
        Args: { p_run_id: string; p_user_id: string }
        Returns: Json
      }
      ungroup_task: { Args: { p_parent_id: string }; Returns: Json }
      unregister_push_token: { Args: { p_token: string }; Returns: undefined }
      user_today: { Args: { p_user_id: string }; Returns: string }
      weekly_plan_removable_task_ids: {
        Args: { p_from: string; p_to: string; p_user_id: string }
        Returns: string[]
      }
      write_note_body: {
        Args: { p_body: string; p_note_id: string; p_reason: string }
        Returns: undefined
      }
    }
    Enums: {
      attachment_kind: "file" | "link"
      exam_kind: "quiz" | "midterm" | "final" | "lab" | "other" | "lab_exam"
      processing_status: "pending" | "processing" | "succeeded" | "failed"
      task_source:
        | "manual"
        | "ai_weekly_plan"
        | "ai_checkin_reschedule"
        | "spaced_repetition"
        | "ai_attachment"
        | "exam_cram"
        | "homework"
      task_status:
        | "pending"
        | "in_progress"
        | "completed"
        | "failed"
        | "rescheduled"
        | "skipped"
      task_type:
        | "problem_set"
        | "concept_review"
        | "derivation"
        | "spaced_review"
        | "mock_exam"
        | "concept_note"
        | "quiz"
        | "feynman"
        | "advanced_problems"
        | "learning"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      attachment_kind: ["file", "link"],
      exam_kind: ["quiz", "midterm", "final", "lab", "other", "lab_exam"],
      processing_status: ["pending", "processing", "succeeded", "failed"],
      task_source: [
        "manual",
        "ai_weekly_plan",
        "ai_checkin_reschedule",
        "spaced_repetition",
        "ai_attachment",
        "exam_cram",
        "homework",
      ],
      task_status: [
        "pending",
        "in_progress",
        "completed",
        "failed",
        "rescheduled",
        "skipped",
      ],
      task_type: [
        "problem_set",
        "concept_review",
        "derivation",
        "spaced_review",
        "mock_exam",
        "concept_note",
        "quiz",
        "feynman",
        "advanced_problems",
        "learning",
      ],
    },
  },
} as const
