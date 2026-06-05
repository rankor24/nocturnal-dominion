plugins {
    id("com.android.application")
    kotlin("android")
}

val gdxVersion: String by project

val gdxNativesArmeabiV7a by configurations.creating
val gdxNativesArm64V8a by configurations.creating
val gdxNativesX86 by configurations.creating
val gdxNativesX86_64 by configurations.creating

android {
    namespace = "com.nocturnaldominion.android"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.nocturnaldominion.android"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets["main"].jniLibs.srcDir(layout.buildDirectory.dir("generated/gdxNatives"))
}

tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(project(":core"))
    implementation("com.badlogicgames.gdx:gdx-backend-android:$gdxVersion")
    gdxNativesArmeabiV7a("com.badlogicgames.gdx:gdx-platform:$gdxVersion:natives-armeabi-v7a")
    gdxNativesArm64V8a("com.badlogicgames.gdx:gdx-platform:$gdxVersion:natives-arm64-v8a")
    gdxNativesX86("com.badlogicgames.gdx:gdx-platform:$gdxVersion:natives-x86")
    gdxNativesX86_64("com.badlogicgames.gdx:gdx-platform:$gdxVersion:natives-x86_64")
}

val unpackGdxNatives by tasks.registering(Sync::class) {
    into(layout.buildDirectory.dir("generated/gdxNatives"))
    from(gdxNativesArmeabiV7a.map { zipTree(it) }) {
        include("libgdx.so")
        into("armeabi-v7a")
    }
    from(gdxNativesArm64V8a.map { zipTree(it) }) {
        include("libgdx.so")
        into("arm64-v8a")
    }
    from(gdxNativesX86.map { zipTree(it) }) {
        include("libgdx.so")
        into("x86")
    }
    from(gdxNativesX86_64.map { zipTree(it) }) {
        include("libgdx.so")
        into("x86_64")
    }
}

tasks.named("preBuild") {
    dependsOn(unpackGdxNatives)
}
