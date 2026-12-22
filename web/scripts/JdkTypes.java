import java.lang.reflect.Modifier;
import java.net.URI;
import java.nio.file.*;
import java.util.*;

/**
 * Prints the JDK types the editor suggests, by package, as src/lib/java/jdk-types.json. Run it
 * with the Java version of the runtime: java scripts/JdkTypes.java > src/lib/java/jdk-types.json
 */
public class JdkTypes {
    // The more likely one is meant first: List is java.util.List before java.awt.List.
    static final String[] PACKAGES = {
        "java.lang", "java.util", "java.util.function", "java.util.stream", "java.util.concurrent",
        "java.util.concurrent.atomic", "java.util.regex", "java.io", "java.math", "java.time", "java.time.format",
        "java.text", "java.nio.file", "java.nio.charset", "javax.swing", "javax.swing.event", "javax.swing.border",
        "javax.swing.table", "javax.swing.text", "javax.swing.tree", "java.awt", "java.awt.event", "java.awt.geom",
        "java.awt.image", "javax.imageio", "java.net"};

    public static void main(String[] args) throws Exception {
        FileSystem jrt = FileSystems.getFileSystem(URI.create("jrt:/"));
        StringJoiner out = new StringJoiner(",\n", "{\n", "\n}\n");
        for (String name : PACKAGES) {
            TreeSet<String> types = new TreeSet<>();
            // Modules without classes in the package are listed too.
            for (Path module : list(jrt.getPath("/packages/" + name), "*")) {
                Path directory = jrt.getPath("/modules/" + module.getFileName() + "/" + name.replace('.', '/'));
                for (Path file : list(directory, "*.class")) {
                    String type = file.getFileName().toString().replace(".class", "");
                    if (type.contains("$") || type.endsWith("-info")) continue;
                    if (Modifier.isPublic(Class.forName(name + "." + type, false, null).getModifiers())) types.add(type);
                }
            }
            out.add("\t\"" + name + "\": \"" + String.join(" ", types) + "\"");
        }
        System.out.print(out);
    }

    static List<Path> list(Path directory, String pattern) throws Exception {
        if (!Files.isDirectory(directory)) return List.of();
        List<Path> out = new ArrayList<>();
        try (DirectoryStream<Path> paths = Files.newDirectoryStream(directory, pattern)) {
            paths.forEach(out::add);
        }
        return out;
    }
}
