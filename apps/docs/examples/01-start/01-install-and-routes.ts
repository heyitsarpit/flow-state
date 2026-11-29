// Install and routes

// Prose: TBD

// Example: the authoring route
import { app, definition, machine } from "flow-state"

// Example: the React route
import { FlowProvider, useActor } from "flow-state/react"

// Example: the testing route
import { Story } from "flow-state/testing"

// Example: the inspect, persistence and server routes
import { inspect } from "flow-state/inspect"
import { layerIndexedDb } from "flow-state/persistence"
import { dehydrate } from "flow-state/server"

void [app, definition, machine, FlowProvider, useActor, Story, inspect, layerIndexedDb, dehydrate]
