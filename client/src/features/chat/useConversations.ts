import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ChatMessage,
  ConversationList,
  MessageList,
} from '@support/shared';
import { api } from '@/lib/apiClient';

export const conversationKeys = {
  all: ['conversations'] as const,
  list: () => [...conversationKeys.all, 'list'] as const,
  detail: (id: string) => [...conversationKeys.all, 'detail', id] as const,
  quota: ['quota'] as const,
};

export function useConversationList() {
  return useQuery({
    queryKey: conversationKeys.list(),
    queryFn: async () => {
      const { data } = await api.get<ConversationList>('/conversations', {
        params: { limit: 50 },
      });
      return data;
    },
  });
}

export function useConversation(id: string | undefined) {
  return useQuery({
    queryKey: conversationKeys.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async () => {
      const { data } = await api.get<MessageList>(`/conversations/${id}`);
      return data;
    },
  });
}

export function useQuota() {
  return useQuery({
    queryKey: conversationKeys.quota,
    queryFn: async () => {
      const { data } = await api.get<{
        used: number;
        limit: number;
        remaining: number;
        resetsAt: string;
      }>('/chat/quota');
      return data;
    },
  });
}

export function useRenameConversation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) => {
      const { data } = await api.patch(`/conversations/${id}`, { title });
      return data;
    },
    onSuccess: async (_data, { id }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: conversationKeys.list() }),
        queryClient.invalidateQueries({ queryKey: conversationKeys.detail(id) }),
      ]);
    },
  });
}

export function useDeleteConversation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/conversations/${id}`);
    },
    onSuccess: async (_data, id) => {
      queryClient.removeQueries({ queryKey: conversationKeys.detail(id) });
      await queryClient.invalidateQueries({ queryKey: conversationKeys.list() });
    },
  });
}

export function useMessageFeedback() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      messageId,
      feedback,
    }: {
      messageId: string;
      conversationId: string;
      feedback: 'up' | 'down' | null;
    }) => {
      const { data } = await api.patch<ChatMessage>(`/messages/${messageId}/feedback`, {
        feedback,
      });
      return data;
    },
    // Rating is a small, reversible action, so the UI reflects it immediately
    // and rolls back only if the request actually fails.
    onMutate: async ({ messageId, conversationId, feedback }) => {
      const key = conversationKeys.detail(conversationId);
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<MessageList>(key);

      queryClient.setQueryData<MessageList>(key, (current) =>
        current
          ? {
              ...current,
              messages: current.messages.map((m) =>
                m.id === messageId ? { ...m, feedback } : m,
              ),
            }
          : current,
      );

      return { previous, key };
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(context.key, context.previous);
    },
  });
}
