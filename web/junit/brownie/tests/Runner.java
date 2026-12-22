// SPDX-License-Identifier: MIT
// Built into static/junit/brownie-tests.jar by build.sh.
package brownie.tests;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.platform.engine.TestExecutionResult;
import org.junit.platform.engine.discovery.DiscoverySelectors;
import org.junit.platform.engine.support.descriptor.ClassSource;
import org.junit.platform.engine.support.descriptor.MethodSource;
import org.junit.platform.launcher.TestExecutionListener;
import org.junit.platform.launcher.TestIdentifier;
import org.junit.platform.launcher.TestPlan;
import org.junit.platform.launcher.core.LauncherConfig;
import org.junit.platform.launcher.core.LauncherDiscoveryRequestBuilder;
import org.junit.platform.launcher.core.LauncherFactory;
import org.junit.vintage.engine.VintageTestEngine;
import org.junit.jupiter.engine.JupiterTestEngine;

/** Runs test classes in the browser and tells the result as JSON. */
public final class Runner {
    private Runner() {}

    /**
     * Gives a list of {class, id, name, status, type, message, frames}. An
     * entry without id is about a whole class that could not be run.
     */
    public static String run(String[] classes, int seconds) {
        ClassLoader loader = Runner.class.getClassLoader();
        List<Map<String, Object>> results = new ArrayList<>();
        LauncherDiscoveryRequestBuilder request = LauncherDiscoveryRequestBuilder.request()
            .configurationParameter("junit.jupiter.execution.timeout.default", seconds + " s")
            .configurationParameter("junit.jupiter.execution.timeout.thread.mode.default", "SEPARATE_THREAD")
            .configurationParameter("junit.platform.discovery.issue.failure.critical", "error");
        int usable = 0;
        for (String name : classes) {
            try {
                // Whatever the tests need and the project lacks shows here.
                Class<?> c = Class.forName(name, false, loader);
                c.getDeclaredMethods();
                c.getDeclaredFields();
                Class.forName(name, true, loader);
                request.selectors(DiscoverySelectors.selectClass(c));
                usable++;
            } catch (Throwable e) {
                results.add(failure(entry(name, null, null), e));
            }
        }
        if (usable > 0) {
            LauncherConfig config = LauncherConfig.builder()
                .enableTestEngineAutoRegistration(false)
                .enableLauncherSessionListenerAutoRegistration(false)
                .enableLauncherDiscoveryListenerAutoRegistration(false)
                .enableTestExecutionListenerAutoRegistration(false)
                .enablePostDiscoveryFilterAutoRegistration(false)
                .addTestEngines(new JupiterTestEngine(), new VintageTestEngine())
                .build();
            LauncherFactory.create(config).execute(request.build(), new Listener(results));
        }
        StringBuilder json = new StringBuilder();
        write(json, results);
        return json.toString();
    }

    private static final class Listener implements TestExecutionListener {
        private final List<Map<String, Object>> results;
        private TestPlan plan;

        Listener(List<Map<String, Object>> results) {
            this.results = results;
        }

        @Override
        public void testPlanExecutionStarted(TestPlan plan) {
            this.plan = plan;
        }

        private Map<String, Object> entryOf(TestIdentifier test) {
            String name = test.getSource().map(source ->
                source instanceof MethodSource m ? m.getClassName() : source instanceof ClassSource c ? c.getClassName() : null).orElse(null);
            for (TestIdentifier t = test; name == null && t != null; t = plan.getParent(t).orElse(null)) {
                if (t.getSource().orElse(null) instanceof ClassSource c) name = c.getClassName();
            }
            return entry(name, test.isTest() ? test.getUniqueId() : null, test.getDisplayName());
        }

        @Override
        public void executionSkipped(TestIdentifier test, String reason) {
            synchronized (results) {
                for (TestIdentifier t : test.isTest() ? List.of(test) : List.copyOf(plan.getDescendants(test))) {
                    if (!t.isTest()) continue;
                    Map<String, Object> entry = entryOf(t);
                    entry.put("status", "skipped");
                    results.add(entry);
                }
            }
        }

        @Override
        public void executionFinished(TestIdentifier test, TestExecutionResult result) {
            boolean passed = result.getStatus() == TestExecutionResult.Status.SUCCESSFUL;
            if (!test.isTest() && passed) return;
            Map<String, Object> entry = entryOf(test);
            if (passed) entry.put("status", "passed");
            else if (result.getStatus() == TestExecutionResult.Status.ABORTED) entry.put("status", "skipped");
            else failure(entry, result.getThrowable().orElse(null));
            synchronized (results) {
                results.add(entry);
            }
        }
    }

    private static Map<String, Object> entry(String type, String id, String name) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("class", type);
        if (id != null) entry.put("id", id);
        if (name != null) entry.put("name", name);
        return entry;
    }

    private static Map<String, Object> failure(Map<String, Object> entry, Throwable e) {
        entry.put("status", "failed");
        while (e instanceof ExceptionInInitializerError && e.getCause() != null) e = e.getCause();
        if (e == null) return entry;
        entry.put("type", e.getClass().getName());
        entry.put("assertion", e instanceof AssertionError);
        entry.put("missing", e instanceof LinkageError || e instanceof ClassNotFoundException);
        if (e.getMessage() != null) entry.put("message", e.getMessage().length() > 2000 ? e.getMessage().substring(0, 2000) : e.getMessage());
        return entry;
    }

    // ---- JSON ----

    private static void write(StringBuilder out, Object value) {
        if (value instanceof List<?> list) {
            out.append('[');
            String comma = "";
            for (Object item : list) {
                out.append(comma);
                write(out, item);
                comma = ",";
            }
            out.append(']');
        } else if (value instanceof Map<?, ?> map) {
            out.append('{');
            String comma = "";
            for (Map.Entry<?, ?> item : map.entrySet()) {
                out.append(comma);
                write(out, item.getKey());
                out.append(':');
                write(out, item.getValue());
                comma = ",";
            }
            out.append('}');
        } else if (value instanceof String text) {
            out.append('"');
            for (int i = 0; i < text.length(); i++) {
                char c = text.charAt(i);
                if (c == '"' || c == '\\') out.append('\\').append(c);
                else if (c < ' ' || Character.isSurrogate(c)) out.append(String.format("\\u%04x", (int) c));
                else out.append(c);
            }
            out.append('"');
        } else {
            out.append(value);
        }
    }
}
