import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication, configurationForConnecting session: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
    configuration.delegateClass = SceneDelegate.self
    return configuration
  }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private var plato: PlatoViewController?

  func scene(
    _ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions
  ) {
    guard let scene = scene as? UIWindowScene else { return }
    #if DEBUG
      ForgetLanguage.run()
    #endif
    let plato = PlatoViewController(home: PlatoAddress.home)
    let window = UIWindow(windowScene: scene)
    #if DEBUG
      Look.give(to: window)
    #endif
    window.rootViewController = plato
    window.makeKeyAndVisible()
    Trace.show(in: scene)
    self.plato = plato
    self.window = window
  }

  func sceneWillResignActive(_ scene: UIScene) { plato?.resignActive() }
  func sceneDidEnterBackground(_ scene: UIScene) { plato?.enterBackground() }
  func sceneWillEnterForeground(_ scene: UIScene) { plato?.enterForeground() }
  func sceneDidBecomeActive(_ scene: UIScene) { plato?.becomeActive() }
}
