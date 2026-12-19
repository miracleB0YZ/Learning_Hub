"use client";

import { createContext, useContext } from "react";

/** Opens the navigation drawer. For full-screen pages that cover the sidebar. */
export const OpenNavigationContext = createContext<() => void>(() => {});

export const useOpenNavigation = () => useContext(OpenNavigationContext);
