import { db } from "../../db";
import { conversations, messages } from "@shared/schema";
import { eq, desc, and } from "drizzle-orm";
import type { Conversation, Message } from "@shared/schema";
import { getMessagesWithActions, saveMessageActions } from "./agent-db";

export interface MessageWithActions extends Message {
  actions?: any[];
}

export interface IChatStorage {
  getConversation(id: number): Promise<Conversation | undefined>;
  getConversationsByUser(userId: string): Promise<Conversation[]>;
  createConversation(title: string, userId: string): Promise<Conversation>;
  deleteConversation(id: number, userId: string): Promise<boolean>;
  getMessagesByConversation(conversationId: number): Promise<MessageWithActions[]>;
  createMessage(conversationId: number, role: string, content: string, actions?: any[]): Promise<MessageWithActions>;
}

export const chatStorage: IChatStorage = {
  async getConversation(id: number) {
    const [conversation] = await db.select().from(conversations).where(eq(conversations.id, id));
    return conversation;
  },

  async getConversationsByUser(userId: string) {
    return db
      .select()
      .from(conversations)
      .where(eq(conversations.userId, userId))
      .orderBy(desc(conversations.createdAt));
  },

  async createConversation(title: string, userId: string) {
    const [conversation] = await db
      .insert(conversations)
      .values({ title, userId })
      .returning();
    return conversation;
  },

  async deleteConversation(id: number, userId: string) {
    const deleted = await db
      .delete(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.userId, userId)))
      .returning({ id: conversations.id });
    if (deleted.length === 0) return false;
    await db.delete(messages).where(eq(messages.conversationId, id));
    return true;
  },

  async getMessagesByConversation(conversationId: number) {
    return getMessagesWithActions(conversationId) as Promise<MessageWithActions[]>;
  },

  async createMessage(conversationId: number, role: string, content: string, actions?: any[]) {
    const [message] = await db
      .insert(messages)
      .values({ conversationId, role, content })
      .returning();
    if (actions && actions.length > 0) {
      await saveMessageActions(message.id, actions);
    }
    return { ...message, actions: actions || [] };
  },
};
