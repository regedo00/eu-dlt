"use client";

import { createContext, useContext } from "react";
import { messages as loadMessages, type Messages } from "@/lib/messages";

const MessagesContext = createContext<Messages>(loadMessages());

export function MessagesProvider({ value, children }: { value: Messages; children: React.ReactNode }) {
  return <MessagesContext.Provider value={value}>{children}</MessagesContext.Provider>;
}

export function useMessages(): Messages {
  return useContext(MessagesContext);
}
