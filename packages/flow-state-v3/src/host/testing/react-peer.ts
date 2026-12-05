import { Option } from "effect";
import type { createElement, useEffect, useMemo, useRef, useState } from "react";
import type { FlowProvider } from "../../react/index.ts";

type ReactPeer = {
  readonly createElement: typeof createElement;
  readonly useEffect: typeof useEffect;
  readonly useMemo: typeof useMemo;
  readonly useRef: typeof useRef;
  readonly useState: typeof useState;
  readonly FlowProvider: typeof FlowProvider;
};

// Resolves react dynamically at module load so flow-state/testing imports cleanly when optional peer react is absent.
export const reactPeer: Option.Option<ReactPeer> = await Promise.all([
  import("react"),
  import("../../react/index.ts"),
]).then(
  ([react, flowReact]) =>
    Option.some({
      createElement: react.createElement,
      useEffect: react.useEffect,
      useMemo: react.useMemo,
      useRef: react.useRef,
      useState: react.useState,
      FlowProvider: flowReact.FlowProvider,
    }),
  () => Option.none(),
);
